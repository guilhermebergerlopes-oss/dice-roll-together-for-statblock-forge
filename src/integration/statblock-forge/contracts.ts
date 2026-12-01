import type { RolledFormula } from '../../core/formula/types.ts';
import { isForgeTemplateRollContract, type ForgeTemplateRollContract } from './templateContracts.ts';
export { isForgeTemplateRollContract, isForgeTemplateDiceSet, computeForgeTemplateExecutionFingerprint, computeForgeTemplateDiceSetFingerprint, computeForgeTemplateRestFingerprint, migrateLegacyForgeTemplateRollContract } from './templateContracts.ts';
export type { ForgeTemplateRollContract, ForgeTemplateDiceFieldContract, ForgeTemplateDiceSetContract, ForgeTemplateDiceGroupContract, ForgeTemplateAdvantageRuleContract } from './templateContracts.ts';
import type {
  RestCharacterSnapshot,
  RestCommitRequest,
  RestStateRepository,
  RestTransactionReceipt,
} from '../../rest/transaction.ts';

/** Versioned public integration contract implemented by Statblock Forge 0.6.0+; permanent session Template package transfer is available in Forge 0.6.1+ as an optional API v3 capability. */
export const STATBLOCK_FORGE_PLUGIN_ID = 'statblock-forge';
export const STATBLOCK_FORGE_API_NAME = 'dice-roll-together';
export const STATBLOCK_FORGE_API_VERSION = 3;

export interface ForgeCharacterDescriptor {
  id: string;
  name: string;
  sourcePath?: string;
}

export interface ForgeTemplateRollDescriptor {
  templateId: string;
  templateName: string;
  diceFieldCount: number;
  duplicateId: boolean;
  valid: boolean;
}

export interface ForgeTemplateRollDescriptorPage {
  offset: number;
  limit: number;
  total: number;
  items: ForgeTemplateRollDescriptor[];
}

export interface ForgeSessionTemplateDescriptor {
  templateId: string;
  templateName: string;
  fingerprint: string;
}

export interface ForgeSessionTemplatePackageV1 {
  version: 1;
  templateId: string;
  templateName: string;
  fileName: string;
  templateFingerprint: string;
  sha256: string;
  sizeBytes: number;
  contents: string;
}

export interface ForgeSessionTemplateInstallInspectionV1 {
  status: 'new' | 'identical' | 'conflict';
  targetPath: string;
  existingPath?: string;
  existingTemplateId?: string;
  existingName?: string;
  existingSha256?: string;
}

export interface ForgeSessionTemplateInstallResultV1 {
  path: string;
  replaced: boolean;
  backupPath?: string;
}

export interface ForgeRollDescriptor {
  characterId: string;
  fieldKey: string;
  label: string;
  originalFormula: string;
  resolvedFormula: string;
  references: string[];
}

/** Partial player-local values used only as suggestions in the GM approval form. */
export interface ForgeDiceFieldReferenceCandidates {
  characterId: string;
  fieldKey: string;
  label: string;
  originalFormula: string;
  references: string[];
  referenceValues: Record<string, number>;
  templateId: string;
  templateFingerprint: string;
}

/**
 * Forge's adapter must resolve displayed Number/Rating values through its own formula rules.
 * Values are returned as a snapshot so the Rest calculator remains synchronous and deterministic.
 */
export type ForgeResolvedNumericFields = Readonly<Record<string, number | null>>;

/**
 * The Forge plugin owns the local character state and implements this repository atomically.
 * commitRest must persist character data, event and idempotency receipt in one logical commit.
 */
export interface ForgePostRollRulePresentation {
  id: string;
  type: string;
  successes: number;
  detail: string;
  groupName?: string;
  cancelled?: boolean;
  selectedDiceIndices?: number[];
  consumedDiceIndices?: number[];
  criticalSuccessDice?: number;
  normalSuccessDice?: number;
  failureDice?: number;
  criticalFailureDice?: number;
  modifications?: Array<{ ruleId: string; operation: string; before: number; after: number; detail: string }>;
  dieTrace?: Array<{ dieIndex: number; outcome: string; reason: string; consumed: boolean; groupIndex?: number; classificationProtected?: boolean; classificationPriority?: number }>;
}

export interface ForgePostRollPresentation {
  successes: number;
  netSuccesses: number;
  diceCount: number;
  remainingDice?: number;
  consumedDice?: number;
  rules: ForgePostRollRulePresentation[];
}

export interface ForgeAtlasRollResult {
  id: string;
  timestamp: number;
  formula: string;
  rolls: Array<Record<string, unknown>>;
  modifiers: number;
  total: number;
  linear?: false;
  crit?: 'high' | 'low' | null;
  diceSet?: { id: string; name: string };
  advantage?: 'advantage' | 'disadvantage';
  postRoll?: ForgePostRollPresentation;
}

export interface ForgeAtlasRollRequest {
  formula: string;
  diceSet?: ForgeTemplateDiceSetContract;
  characterName: string;
  fieldLabel: string;
  /** Local GM note path only. Player paths are never sent over the network. */
  localCharacterPath?: string;
}

export interface ForgeDiceRollResultPresentationRequest {
  /** Optional player-local path; never transmitted through the session. */
  characterPath?: string;
  characterName: string;
  playerName: string;
  fieldLabel: string;
  result: ForgeAtlasRollResult;
}

export interface ForgeMountedStatblockViewHandle {
  refresh(): Promise<void>;
  dispose(): Promise<void>;
}

export interface StatblockForgeRollApiV3 extends RestStateRepository {
  apiVersion: 3;
  /** Lightweight, paginated metadata. Optional so the base API v3 remains backward-compatible. */
  listTemplateRollContractDescriptors?(options?: { offset?: number; limit?: number }): Promise<ForgeTemplateRollDescriptorPage>;
  /** Legacy full-catalog method retained for compatibility and tests; sessions must fetch selected IDs only. */
  listTemplateRollContracts(): Promise<ForgeTemplateRollContract[]>;
  getTemplateRollContract(templateId: string, options?: { requireDiceSet?: boolean }): Promise<ForgeTemplateRollContract | null>;
  listCharacters(): Promise<ForgeCharacterDescriptor[]>;
  readCharacter(characterId: string): Promise<RestCharacterSnapshot & { templateId: string; templateFingerprint: string; templateRestFingerprint: string } | null>;
  /** Reads only the character's linked Template ID; does not require a local custom Set Dice JSON. */
  readCharacterTemplateIdentity?(characterId: string): Promise<{ templateId: string; revision: string } | null>;
  prepareDiceFieldRoll(characterId: string, fieldKey: string): Promise<(ForgeRollDescriptor & {
    referenceValues: Record<string, number>;
    templateId: string;
    templateFingerprint: string;
  }) | null>;
  /** Optional API v3 capability: returns resolvable candidates without requiring every formula reference to be populated locally. */
  collectDiceFieldReferenceCandidates?(characterId: string, fieldKey: string): Promise<ForgeDiceFieldReferenceCandidates | null>;
  /** Exports an approved session Template as a portable file package. */
  exportSessionTemplatePackage?(templateId: string): Promise<ForgeSessionTemplatePackageV1 | null>;
  /** Inspects permanent installation conflicts before asking the player to overwrite. */
  inspectSessionTemplateInstall?(pkg: ForgeSessionTemplatePackageV1): Promise<ForgeSessionTemplateInstallInspectionV1>;
  /** Installs into the normal Forge Template folder; conflicts require exact confirmation and create a backup. */
  installSessionTemplatePackage?(pkg: ForgeSessionTemplatePackageV1, overwrite?: { path: string; sha256: string }): Promise<ForgeSessionTemplateInstallResultV1>;
  /** Optional Atlas bridge. Returns null when no visible Atlas map is available. */
  rollOnAtlas?(request: ForgeAtlasRollRequest): Promise<ForgeAtlasRollResult | null> | ForgeAtlasRollResult | null;
  /** Optional player-side result dialog, invoked after the host-authoritative result returns. */
  showDiceRollTogetherResult?(request: ForgeDiceRollResultPresentationRequest): void;
  /** Mounts the canonical Forge statblock renderer into a DRT-owned player view. */
  mountCharacterStatblock?(characterId: string, container: HTMLElement): Promise<ForgeMountedStatblockViewHandle>;
  /** Refreshes an open local Forge sheet after a Rest commit has been written. */
  refreshCharacter?(characterId: string): Promise<void> | void;
  resolveRestNumericFields(
    characterId: string,
    snapshot: RestCharacterSnapshot,
  ): Promise<ForgeResolvedNumericFields>;
  findRestReceipt(idempotencyKey: string): Promise<RestTransactionReceipt | null>;
  commitRest(request: RestCommitRequest): Promise<RestTransactionReceipt>;
  authorizeRest?(actorId: string, characterId: string): boolean | Promise<boolean>;
}

export interface ForgeApiProvider {
  getDiceRollTogetherApi(): unknown;
}

export function getForgeApiCompatibilityIssues(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['The Forge API provider did not return an object.'];
  const api = value as Record<string, unknown>;
  const issues: string[] = [];
  if (api.apiVersion !== STATBLOCK_FORGE_API_VERSION) {
    issues.push(`Expected API v${STATBLOCK_FORGE_API_VERSION}, received ${String(api.apiVersion ?? 'no apiVersion')}.`);
  }
  const requiredMethods = [
    'listTemplateRollContracts', 'getTemplateRollContract', 'listCharacters',
    'prepareDiceFieldRoll', 'resolveRestNumericFields', 'readCharacter',
    'findRestReceipt', 'commitRest',
  ];
  const missing = requiredMethods.filter((name) => typeof api[name] !== 'function');
  if (missing.length > 0) issues.push(`Missing API methods: ${missing.join(', ')}.`);
  return issues;
}

export function isCompatibleForgeApi(value: unknown): value is StatblockForgeRollApiV3 {
  return getForgeApiCompatibilityIssues(value).length === 0;
}


export interface ForgeRollExecutionAdapter {
  roll(formula: string): RolledFormula;
}
