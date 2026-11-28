import { secureRandomUUID as randomUUID } from '../platform/portableCrypto.ts';
import { parseForgeRawFormula } from '../core/formula/parser.ts';
import { rollParsedFormula } from '../core/formula/roller.ts';
import type { StatblockForgeRollApiV3 } from '../integration/statblock-forge/contracts.ts';
import { readRestButtons, type RestButton, type RestChoicePick, type RestValidationIssue } from './model.ts';
import { createRemoteRestProfile, type RemoteRestProfile } from './remoteProfile.ts';
import {
  RestTransactionCoordinator,
  RestTransactionError,
  type ExecuteRestResult,
  type RestCharacterSnapshot,
  type RestStateRepository,
} from './transaction.ts';

export interface RestWorkspaceCharacter {
  id: string;
  name: string;
  sourcePath?: string;
}

export interface LoadedRestCharacter {
  snapshot: RestCharacterSnapshot;
  buttons: RestButton[];
  issues: RestValidationIssue[];
}

export interface RestWorkspaceExecuteRequest {
  actorId: string;
  characterId: string;
  buttonId: string;
  picks: readonly RestChoicePick[];
  spends: Readonly<Record<string, number>>;
  idempotencyKey?: string;
}

export interface RestWorkspaceExecuteResult extends ExecuteRestResult {
  /** Null means the transaction committed but the updated Forge snapshot could not be reloaded. */
  updatedSnapshot: RestCharacterSnapshot | null;
}

/**
 * UI-facing service. It uses the Forge plugin's atomic character repository directly;
 * the Forge plugin remains the owner of the local statblock and its persisted state.
 */
export class RestWorkspaceService {
  private readonly forge: StatblockForgeRollApiV3;

  constructor(forge: StatblockForgeRollApiV3) {
    this.forge = forge;
  }

  async listCharacters(): Promise<RestWorkspaceCharacter[]> {
    const characters = await this.forge.listCharacters();
    return characters
      .filter((character) => Boolean(character) && typeof character.id === 'string' && character.id.length > 0
        && typeof character.name === 'string' && character.name.length > 0)
      .map((character) => ({
        id: character.id,
        name: character.name,
        ...(character.sourcePath ? { sourcePath: character.sourcePath } : {}),
      }));
  }

  async loadCharacter(characterId: string): Promise<LoadedRestCharacter> {
    const snapshot = await this.forge.readCharacter(characterId);
    if (!snapshot) throw new Error('The selected character is no longer available in Statblock Forge.');
    const parsed = readRestButtons(snapshot.template.recovery);
    return { snapshot, buttons: parsed.buttons, issues: parsed.issues };
  }

  async createRemoteProfile(characterId: string, characterName: string): Promise<RemoteRestProfile> {
    const snapshot = await this.forge.readCharacter(characterId);
    if (!snapshot) throw new Error('The selected character is no longer available in Statblock Forge.');
    const numericFields = await this.forge.resolveRestNumericFields(characterId, snapshot);
    const latest = await this.forge.readCharacter(characterId);
    if (!latest || latest.revision !== snapshot.revision) {
      throw new RestTransactionError('state-conflict', 'The character changed while its Rest profile was being prepared. Reload it and try again.');
    }
    return createRemoteRestProfile(snapshot, characterName, numericFields);
  }

  async execute(request: RestWorkspaceExecuteRequest): Promise<RestWorkspaceExecuteResult> {
    const sourceSnapshot = await this.forge.readCharacter(request.characterId);
    if (!sourceSnapshot) throw new Error('The selected character is no longer available in Statblock Forge.');
    const numericValues = await this.forge.resolveRestNumericFields(request.characterId, sourceSnapshot);

    // The numeric Field snapshot and Rest calculation must refer to the same Forge revision.
    // A changed sheet is rejected and the UI must reload it before trying again.
    const guardedRepository: RestStateRepository = {
      readCharacter: async (characterId) => {
        const current = await this.forge.readCharacter(characterId);
        if (current && characterId === request.characterId && current.revision !== sourceSnapshot.revision) {
          throw new RestTransactionError('state-conflict', 'The character changed while Rest values were being prepared. Reload the character and review the Rest again.');
        }
        return current;
      },
      findRestReceipt: (idempotencyKey) => this.forge.findRestReceipt(idempotencyKey),
      commitRest: (commit) => this.forge.commitRest(commit),
    };

    const coordinator = new RestTransactionCoordinator(guardedRepository, {
      authorize: this.forge.authorizeRest
        ? (actorId, characterId) => this.forge.authorizeRest!(actorId, characterId)
        : undefined,
      resolveNumericField: (fieldKey) => {
        const value = numericValues[fieldKey];
        return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000_000 ? value : null;
      },
      roll: (formula) => {
        const parsed = parseForgeRawFormula(formula);
        if (!parsed.ok) return null;
        try {
          return rollParsedFormula(parsed).total;
        } catch {
          return null;
        }
      },
    });

    const transactionRequest = {
      actorId: request.actorId,
      characterId: request.characterId,
      buttonId: request.buttonId,
      idempotencyKey: request.idempotencyKey ?? randomUUID(),
      picks: request.picks,
      spends: request.spends,
    };
    let result: ExecuteRestResult;
    try {
      result = await coordinator.execute(transactionRequest);
    } catch (error) {
      // If the provider lost the response after an atomic commit, query the durable receipt
      // and replay the same intent. The coordinator returns the original event without rerolling.
      const receipt = await this.forge.findRestReceipt(transactionRequest.idempotencyKey).catch(() => null);
      if (!receipt) throw error;
      result = await coordinator.execute(transactionRequest);
    }
    let updatedSnapshot: RestCharacterSnapshot | null = null;
    try {
      updatedSnapshot = await this.forge.readCharacter(request.characterId);
    } catch {
      // The Rest receipt is already committed. Keep the receipt visible and let the UI reload later.
    }
    return { ...result, updatedSnapshot };
  }
}
