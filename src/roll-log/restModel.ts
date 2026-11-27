import type { RestTransactionReceipt } from '../rest/transaction.ts';
import type { RestCalculationResult } from '../rest/engine.ts';

export interface SharedRestLogEntry {
  eventId: string;
  requestId: string;
  idempotencyKey: string;
  playerId: string;
  playerName: string;
  characterId: string;
  characterName: string;
  buttonId: string;
  buttonName: string;
  receipt: RestTransactionReceipt;
  calculation: Omit<RestCalculationResult, 'data'>;
  /** Target-side result for a completed, coordinated For Others Rest action. */
  forOthers?: {
    targetPlayerId: string;
    targetCharacterId: string;
    targetCharacterName: string;
    actionNames: string[];
    targetReceipt: RestTransactionReceipt;
    calculation: Omit<RestCalculationResult, 'data'>;
  };
  createdAt: number;
}

const MAX_ENTRIES = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export class RestLogStore {
  private readonly entries: SharedRestLogEntry[] = [];
  private readonly eventIds = new Set<string>();

  add(entry: SharedRestLogEntry): boolean {
    if (this.eventIds.has(entry.eventId)) return false;
    this.entries.push(structuredClone(entry));
    this.eventIds.add(entry.eventId);
    while (this.entries.length > MAX_ENTRIES) {
      const removed = this.entries.shift();
      if (removed) this.eventIds.delete(removed.eventId);
    }
    return true;
  }

  list(): SharedRestLogEntry[] {
    return this.entries.map((entry) => structuredClone(entry));
  }

  restore(entries: readonly unknown[]): void {
    if (entries.length > MAX_ENTRIES || entries.some((entry) => !isSharedRestLogEntry(entry))) {
      throw new Error('Persisted Rest Log data is invalid or exceeds the entry limit.');
    }
    this.clear();
    for (const entry of entries) this.add(entry as SharedRestLogEntry);
  }

  clear(): void {
    this.entries.length = 0;
    this.eventIds.clear();
  }
}

export function isSharedRestLogEntry(value: unknown): value is SharedRestLogEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  if (typeof entry.eventId !== 'string' || typeof entry.requestId !== 'string'
    || typeof entry.idempotencyKey !== 'string' || typeof entry.playerId !== 'string'
    || typeof entry.playerName !== 'string' || typeof entry.characterId !== 'string'
    || typeof entry.characterName !== 'string' || typeof entry.buttonId !== 'string'
    || typeof entry.buttonName !== 'string' || typeof entry.createdAt !== 'number'
    || !Number.isFinite(entry.createdAt)) return false;
  if (!entry.receipt || typeof entry.receipt !== 'object' || !entry.calculation || typeof entry.calculation !== 'object') return false;
  const receipt = entry.receipt as Record<string, unknown>;
  const calculation = entry.calculation as Record<string, unknown>;
  const forOthers = entry.forOthers;
  const forOthersRecord = isRecord(forOthers) ? forOthers : null;
  const actionNames = forOthersRecord?.actionNames;
  const targetReceipt = forOthersRecord?.targetReceipt;
  const targetCalculation = forOthersRecord?.calculation;
  const forOthersValid = forOthers === undefined || (
    forOthersRecord !== null
    && typeof forOthersRecord.targetPlayerId === 'string'
    && typeof forOthersRecord.targetCharacterId === 'string'
    && typeof forOthersRecord.targetCharacterName === 'string'
    && Array.isArray(actionNames)
    && actionNames.every((name: unknown) => typeof name === 'string')
    && isRecord(targetReceipt)
    && isRecord(targetCalculation)
    && targetReceipt.characterId === forOthersRecord.targetCharacterId
    && Array.isArray(targetCalculation.resourceChanges)
    && Array.isArray(targetCalculation.counterChanges)
    && Array.isArray(targetCalculation.formulaRolls)
    && Array.isArray(targetCalculation.skipped)
  );
  return forOthersValid && receipt.idempotencyKey === entry.idempotencyKey
    && receipt.characterId === entry.characterId
    && Array.isArray(calculation.resourceChanges)
    && Array.isArray(calculation.counterChanges)
    && Array.isArray(calculation.formulaRolls)
    && Array.isArray(calculation.skipped);
}
