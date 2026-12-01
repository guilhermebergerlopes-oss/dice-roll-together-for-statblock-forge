import { secureRandomUUID as randomUUID } from '../../platform/portableCrypto.ts';
import { parseForgeDiceFormula, splitWrittenAdvantage } from '../../core/formula/parser.ts';
import { resolveConditionalDiceFormula, validateConditionalDiceFormula } from '../../core/formula/conditionalDiceFormula.ts';
import { resolveForgeReferences } from '../../core/formula/references.ts';
import { isOpaqueCharacterId } from '../../security/opaqueCharacterId.ts';
import { CharacterVerificationChallengeRegistry, type CharacterVerificationChallenge, type CharacterVerificationSourceProof } from '../../security/characterVerificationChallenge.ts';
import { isForgeTemplateRollContract, migrateLegacyForgeTemplateRollContract, type ForgeTemplateRollContract } from '../../integration/statblock-forge/templateContracts.ts';

export interface CharacterVerificationProposalInput {
  version: 3;
  characterId: string;
  characterName: string;
  sourceRevision: string;
  templateId: string;
  templateFingerprint: string;
  /** Candidate values resolved by the player's Forge. The GM may confirm or replace them. */
  referenceValues: Record<string, number>;
  /** One-use host challenge binds this snapshot to a fresh, specific verification request. */
  sourceProof: CharacterVerificationSourceProof;
}

export interface ApprovedDiceFieldProfile {
  fieldKey: string;
  label: string;
  /** Formula copied from the GM's matching local Forge Template, never from the player packet. */
  hostFormula: string;
  references: string[];
}

export interface CharacterVerificationProposal {
  proposalId: string;
  ownerPlayerId: string;
  playerName: string;
  submittedAt: number;
  profile: CharacterVerificationProposalInput;
  /** Immutable formulas and Field keys generated from the GM's local template contract. */
  hostFields: ApprovedDiceFieldProfile[];
  candidateValues: Record<string, number>;
  sourceEvidence: { challengeId: string; digest: string; issuedAt: number; verifiedAt: number };
}

export interface ApprovedCharacterProfile {
  profileId: string;
  ownerPlayerId: string;
  playerName: string;
  characterId: string;
  characterName: string;
  sourceRevision: string;
  templateId: string;
  templateName: string;
  templateFingerprint: string;
  fieldKeys: string[];
  fields: ApprovedDiceFieldProfile[];
  /** GM-confirmed values for template references. Formula definitions always come from the trusted Template. */
  authoritativeValues: Record<string, number>;
  /** Freshness and integrity evidence. This is not cryptographic proof that client values are truthful. */
  sourceEvidence: { challengeId: string; digest: string; issuedAt: number; verifiedAt: number } | null;
  verificationMode: 'template-match-gm-values';
  approvedAt: number;
}

export interface PersistedVerifiedCharacterProfilesV7 {
  version: 7;
  trustedTemplates: ForgeTemplateRollContract[];
  proposals: CharacterVerificationProposal[];
  approved: ApprovedCharacterProfile[];
}

export interface PersistedVerifiedCharacterProfilesV6 {
  version: 6;
  trustedTemplates: unknown[];
  proposals: CharacterVerificationProposal[];
  approved: ApprovedCharacterProfile[];
}

/** Previous snapshots are read safely; v5 approvals survive with legacy evidence marked null. */
type LegacyPersistedProfiles = { version: 1 | 2 | 3 | 4; proposals: unknown[]; approved: unknown[] };
interface PersistedVerifiedCharacterProfilesV5 {
  version: 5;
  trustedTemplates: unknown[];
  proposals: unknown[];
  approved: unknown[];
}
export type PersistedVerifiedCharacterProfiles = PersistedVerifiedCharacterProfilesV7 | PersistedVerifiedCharacterProfilesV6 | PersistedVerifiedCharacterProfilesV5 | LegacyPersistedProfiles;

const MAX_FIELDS = 64;
const MAX_PROFILE_BYTES = 8 * 1024;
const MAX_PROPOSALS = 64;
const MAX_APPROVED_PROFILES = 128;
const MAX_TRUSTED_TEMPLATES = 256;
const PROFILE_KEY = (playerId: string, characterId: string): string => `${playerId}\u0000${characterId}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function boundedText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = new Set(allowed);
  return Object.keys(value).every((key) => keys.has(key));
}

function isReferenceValues(value: unknown, expectedKeys: readonly string[]): value is Record<string, number> {
  if (!isRecord(value) || Object.keys(value).length !== expectedKeys.length) return false;
  const expected = new Set(expectedKeys);
  return Object.entries(value).every(([key, item]) => expected.has(key)
    && typeof item === 'number' && Number.isFinite(item) && Math.abs(Number(item)) <= 1_000_000_000);
}

function referencesForTemplate(contract: ForgeTemplateRollContract): string[] {
  return [...new Set(contract.diceFields.flatMap((field) => field.references))].sort();
}

/** Candidate values are suggestions only; unresolved references are intentionally omitted. */
function isReferenceCandidateValues(value: unknown, allowedKeys: readonly string[]): value is Record<string, number> {
  if (!isRecord(value) || Object.keys(value).length > allowedKeys.length) return false;
  const allowed = new Set(allowedKeys);
  return Object.entries(value).every(([key, item]) => allowed.has(key)
    && typeof item === 'number' && Number.isFinite(item) && Math.abs(Number(item)) <= 1_000_000_000);
}

function candidateMapsMatch(left: Record<string, number>, right: Record<string, number>): boolean {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) =>
    key === rightKeys[index] && left[key] === right[key]);
}

function validateTemplateDiceFields(contract: ForgeTemplateRollContract): ApprovedDiceFieldProfile[] {
  if (contract.diceFields.length > MAX_FIELDS) {
    throw new Error('The matching GM Template exceeds the supported Dice Field limit.');
  }
  const fields: ApprovedDiceFieldProfile[] = [];
  const fieldKeys = new Set(contract.fieldKeys);
  const seen = new Set<string>();
  for (const field of contract.diceFields) {
    if (!fieldKeys.has(field.fieldKey) || seen.has(field.fieldKey)) throw new Error('The GM Template contains duplicate or unknown Dice Field keys.');
    seen.add(field.fieldKey);
    const sampleValues = Object.fromEntries(field.references.map((reference) => [reference, 1]));
    const declaredRoots = contract.fieldKeys;
    const resolved = resolveForgeReferences(field.formula, (path) => sampleValues[path], declaredRoots, true);
    // A Dice Field may contain only a modifier; Forge completes it with the active
    // Dice Set's default dice at execution time. The parser still validates the text.
    const written = resolved.ok ? splitWrittenAdvantage(resolved.formula) : null;
    const valid = Boolean(written) && validateConditionalDiceFormula(written!.formula, (branch) => {
      const parsedBranch = parseForgeDiceFormula(branch);
      return parsedBranch.ok && parsedBranch.terms.some((term) => term.kind === 'dice');
    });
    if (!valid) {
      throw new Error(`The Dice Field formula in the GM Template is invalid: ${field.label}.`);
    }
    const selectedSample = written ? resolveConditionalDiceFormula(written.formula) : null;
    const parsed = selectedSample ? parseForgeDiceFormula(`${selectedSample}${written?.requestedAdvantage ? ` ${written.requestedAdvantage === 'advantage' ? 'adv' : 'dis'}` : ''}`) : null;
    if (!parsed?.ok) throw new Error(`The Dice Field formula in the GM Template is invalid: ${field.label}.`);
    if (parsed.requestedAdvantage && !contract.diceSet[parsed.requestedAdvantage]) {
      throw new Error(`The ${contract.diceSet.name} Dice Set does not define ${parsed.requestedAdvantage} for ${field.label}.`);
    }
    fields.push({ fieldKey: field.fieldKey, label: field.label, hostFormula: field.formula, references: [...field.references] });
  }
  return fields;
}

export function isCharacterVerificationProposalInput(value: unknown): value is CharacterVerificationProposalInput {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'characterId', 'characterName', 'sourceRevision', 'templateId', 'templateFingerprint', 'referenceValues', 'sourceProof'])
    || value.version !== 3 || !isOpaqueCharacterId(value.characterId)
    || !boundedText(value.characterName, 80) || !boundedText(value.sourceRevision, 128)
    || !boundedText(value.templateId, 128) || typeof value.templateFingerprint !== 'string'
    || !/^[a-f0-9]{64}$/.test(value.templateFingerprint) || !isRecord(value.referenceValues)
    || Object.keys(value.referenceValues).length > MAX_FIELDS * 4
    || Object.entries(value.referenceValues).some(([key, item]) => !boundedText(key, 120)
      || typeof item !== 'number' || !Number.isFinite(item) || Math.abs(Number(item)) > 1_000_000_000)) return false;
  const proof = value.sourceProof;
  if (!isRecord(proof) || !hasOnlyKeys(proof, ['challengeId', 'nonce', 'issuedAt', 'digest'])
    || !boundedText(proof.challengeId, 100) || typeof proof.nonce !== 'string' || !/^[a-f0-9]{64}$/.test(proof.nonce)
    || typeof proof.issuedAt !== 'number' || !Number.isFinite(proof.issuedAt)
    || typeof proof.digest !== 'string' || !/^[a-f0-9]{64}$/.test(proof.digest)) return false;
  return new TextEncoder().encode(JSON.stringify(value)).length <= MAX_PROFILE_BYTES;
}

function isHostField(value: unknown): value is ApprovedDiceFieldProfile {
  if (!isRecord(value) || !hasOnlyKeys(value, ['fieldKey', 'label', 'hostFormula', 'references'])
    || !boundedText(value.fieldKey, 100) || !boundedText(value.label, 80)
    || typeof value.hostFormula !== 'string' || value.hostFormula.length < 1 || value.hostFormula.length > 5000
    || !Array.isArray(value.references) || value.references.length > 80
    || value.references.some((item) => !boundedText(item, 120))) return false;
  return true;
}

function isProposal(value: unknown): value is CharacterVerificationProposal {
  if (!isRecord(value) || !hasOnlyKeys(value, ['proposalId', 'ownerPlayerId', 'playerName', 'submittedAt', 'profile', 'hostFields', 'candidateValues', 'sourceEvidence'])
    || !boundedText(value.proposalId, 100) || !boundedText(value.ownerPlayerId, 128)
    || !boundedText(value.playerName, 40) || typeof value.submittedAt !== 'number' || !Number.isFinite(value.submittedAt)
    || !isCharacterVerificationProposalInput(value.profile) || !Array.isArray(value.hostFields)
    || value.hostFields.length > MAX_FIELDS || !value.hostFields.every(isHostField)
    || !isRecord(value.candidateValues) || !isRecord(value.sourceEvidence)
    || !hasOnlyKeys(value.sourceEvidence, ['challengeId', 'digest', 'issuedAt', 'verifiedAt'])
    || !boundedText(value.sourceEvidence.challengeId, 100)
    || typeof value.sourceEvidence.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.sourceEvidence.digest)
    || typeof value.sourceEvidence.issuedAt !== 'number' || !Number.isFinite(value.sourceEvidence.issuedAt)
    || typeof value.sourceEvidence.verifiedAt !== 'number' || !Number.isFinite(value.sourceEvidence.verifiedAt)) return false;
  const references = [...new Set((value.hostFields as ApprovedDiceFieldProfile[]).flatMap((field) => field.references))].sort();
  return new Set((value.hostFields as ApprovedDiceFieldProfile[]).map((field) => field.fieldKey)).size === value.hostFields.length
    && isReferenceCandidateValues(value.candidateValues, references)
    && candidateMapsMatch(value.profile.referenceValues, value.candidateValues);
}

function isApproved(value: unknown): value is ApprovedCharacterProfile {
  if (!isRecord(value) || !hasOnlyKeys(value, ['profileId', 'ownerPlayerId', 'playerName', 'characterId', 'characterName', 'sourceRevision', 'templateId', 'templateName', 'templateFingerprint', 'fieldKeys', 'fields', 'authoritativeValues', 'sourceEvidence', 'verificationMode', 'approvedAt'])
    || !boundedText(value.profileId, 100) || !boundedText(value.ownerPlayerId, 128)
    || !boundedText(value.playerName, 40) || !isOpaqueCharacterId(value.characterId)
    || !boundedText(value.characterName, 80) || !boundedText(value.sourceRevision, 128)
    || !boundedText(value.templateId, 128) || !boundedText(value.templateName, 120)
    || typeof value.templateFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.templateFingerprint)
    || !Array.isArray(value.fieldKeys) || value.fieldKeys.length > 128 || value.fieldKeys.some((key) => !boundedText(key, 100))
    || !Array.isArray(value.fields) || value.fields.length > MAX_FIELDS || !value.fields.every(isHostField)
    || (value.sourceEvidence !== undefined && value.sourceEvidence !== null && (!isRecord(value.sourceEvidence)
      || !hasOnlyKeys(value.sourceEvidence, ['challengeId', 'digest', 'issuedAt', 'verifiedAt'])
      || !boundedText(value.sourceEvidence.challengeId, 100)
      || typeof value.sourceEvidence.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.sourceEvidence.digest)
      || typeof value.sourceEvidence.issuedAt !== 'number' || !Number.isFinite(value.sourceEvidence.issuedAt)
      || typeof value.sourceEvidence.verifiedAt !== 'number' || !Number.isFinite(value.sourceEvidence.verifiedAt)))
    || value.verificationMode !== 'template-match-gm-values'
    || typeof value.approvedAt !== 'number' || !Number.isFinite(value.approvedAt)) return false;
  const fields = value.fields as ApprovedDiceFieldProfile[];
  const references = [...new Set(fields.flatMap((field) => field.references))].sort();
  return new Set(fields.map((field) => field.fieldKey)).size === fields.length
    && new Set(value.fieldKeys).size === value.fieldKeys.length
    && isReferenceValues(value.authoritativeValues, references);
}

export interface TemplateSyncResult {
  added: number;
  updated: number;
  removed: number;
  revokedProfiles: number;
}

/**
 * Stores GM-local Template contracts. Incoming player formulas are never used
 * as execution source; the host copies formulas from this registry after an
 * exact Template ID + SHA-256 execution fingerprint match.
 */
export class VerifiedCharacterProfileRegistry {
  private readonly proposals = new Map<string, CharacterVerificationProposal>();
  private readonly approved = new Map<string, ApprovedCharacterProfile>();
  private readonly trustedTemplates = new Map<string, ForgeTemplateRollContract>();
  private readonly challenges = new CharacterVerificationChallengeRegistry();

  issueChallenge(ownerPlayerId: string): CharacterVerificationChallenge {
    return this.challenges.issue(ownerPlayerId);
  }

  syncTrustedTemplates(contracts: unknown): TemplateSyncResult {
    if (!Array.isArray(contracts) || contracts.length > MAX_TRUSTED_TEMPLATES
      || !contracts.every((item) => isForgeTemplateRollContract(item) && item.diceSetAvailable === true)) {
      throw new Error('The GM Statblock Forge returned an invalid or oversized Template contract catalog.');
    }
    const next = new Map<string, ForgeTemplateRollContract>();
    for (const contract of contracts) {
      if (next.has(contract.templateId)) throw new Error(`The GM Vault contains duplicate Template IDs: ${contract.templateId}.`);
      // Validate the host's own formula definitions before trusting them.
      validateTemplateDiceFields(contract);
      next.set(contract.templateId, structuredClone(contract));
    }
    let added = 0;
    let updated = 0;
    let removed = 0;
    const changedIds = new Set<string>();
    for (const [id, contract] of next) {
      const previous = this.trustedTemplates.get(id);
      if (!previous) added += 1;
      else {
        const templateDefinitionChanged = previous.fingerprint !== contract.fingerprint;
        const diceSetChanged = previous.diceSetFingerprint !== contract.diceSetFingerprint;
        if (templateDefinitionChanged || diceSetChanged) updated += 1;
        // Set Dice configuration is owned by the GM. Updating only its JSON must
        // not invalidate a character approval for an unchanged .forgetemplate.
        if (templateDefinitionChanged) changedIds.add(id);
      }
    }
    for (const [id] of this.trustedTemplates) if (!next.has(id)) { removed += 1; changedIds.add(id); }
    let revokedProfiles = 0;
    for (const [key, profile] of this.approved) {
      const current = next.get(profile.templateId);
      if (!current || current.fingerprint !== profile.templateFingerprint || changedIds.has(profile.templateId)) {
        this.approved.delete(key);
        revokedProfiles += 1;
      }
    }
    for (const [id, proposal] of this.proposals) {
      const current = next.get(proposal.profile.templateId);
      if (!current || current.fingerprint !== proposal.profile.templateFingerprint || changedIds.has(proposal.profile.templateId)) {
        this.proposals.delete(id);
      }
    }
    this.trustedTemplates.clear();
    for (const [id, contract] of next) this.trustedTemplates.set(id, contract);
    return { added, updated, removed, revokedProfiles };
  }

  listTrustedTemplates(): ForgeTemplateRollContract[] {
    return [...this.trustedTemplates.values()].map((contract) => structuredClone(contract));
  }

  getTrustedTemplate(templateId: string): ForgeTemplateRollContract | null {
    const contract = this.trustedTemplates.get(templateId);
    return contract ? structuredClone(contract) : null;
  }

  propose(ownerPlayerId: string, playerName: string, profile: unknown): CharacterVerificationProposal {
    if (!boundedText(ownerPlayerId, 128) || !boundedText(playerName, 40) || !isCharacterVerificationProposalInput(profile)) {
      throw new Error('The character verification request is invalid or contains unsupported reference values.');
    }
    const contract = this.trustedTemplates.get(profile.templateId);
    if (!contract) {
      const id = profile.templateId.slice(0, 72);
      throw new Error(`Template ID "${id}" is not in the GM's active trusted session catalog. It may be installed but not selected. Refresh Session Templates, select this ID, and apply the catalog.`);
    }
    if (contract.fingerprint !== profile.templateFingerprint) {
      throw new Error('The Template ID exists on the GM computer, but its execution fingerprint differs. The player and GM must use the same Template version.');
    }
    const hostFields = validateTemplateDiceFields(contract);
    const references = [...new Set(hostFields.flatMap((field) => field.references))].sort();
    if (!isReferenceCandidateValues(profile.referenceValues, references)) {
      throw new Error('The submitted candidate values contain unsupported or unrelated references. Refresh the character profile and try again.');
    }
    if (profile.templateId !== contract.templateId) throw new Error('Template identity mismatch.');
    const sourceEvidence = this.challenges.verifyAndConsume(ownerPlayerId, profile, profile.sourceProof);
    const key = PROFILE_KEY(ownerPlayerId, profile.characterId);
    const replacedProposalIds = [...this.proposals.values()]
      .filter((proposal) => PROFILE_KEY(proposal.ownerPlayerId, proposal.profile.characterId) === key)
      .map((proposal) => proposal.proposalId);
    if (replacedProposalIds.length === 0 && this.proposals.size >= MAX_PROPOSALS) {
      throw new Error('The host has too many pending character profile proposals. Resolve existing proposals first.');
    }
    for (const id of replacedProposalIds) this.proposals.delete(id);
    this.approved.delete(key);
    const proposal: CharacterVerificationProposal = {
      proposalId: randomUUID(), ownerPlayerId, playerName, submittedAt: Date.now(),
      profile: structuredClone(profile), hostFields, candidateValues: structuredClone(profile.referenceValues), sourceEvidence,
    };
    this.proposals.set(proposal.proposalId, proposal);
    return structuredClone(proposal);
  }

  approve(proposalId: string, authoritativeValues: Record<string, number> = {}): ApprovedCharacterProfile {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) throw new Error('This character profile proposal is no longer pending.');
    const contract = this.trustedTemplates.get(proposal.profile.templateId);
    if (!contract || contract.fingerprint !== proposal.profile.templateFingerprint) {
      throw new Error('The GM Template changed or is no longer installed. Refresh the Template catalog and ask the player to submit again.');
    }
    const references = [...new Set(proposal.hostFields.flatMap((field) => field.references))].sort();
    if (!isReferenceValues(authoritativeValues, references)) {
      throw new Error('Confirm exactly one safe integer value for every Field referenced by the matching GM Template.');
    }
    const key = PROFILE_KEY(proposal.ownerPlayerId, proposal.profile.characterId);
    const approved: ApprovedCharacterProfile = {
      profileId: randomUUID(), ownerPlayerId: proposal.ownerPlayerId, playerName: proposal.playerName,
      characterId: proposal.profile.characterId, characterName: proposal.profile.characterName,
      sourceRevision: proposal.profile.sourceRevision, templateId: contract.templateId,
      templateName: contract.templateName, templateFingerprint: contract.fingerprint,
      fieldKeys: [...contract.fieldKeys], fields: structuredClone(proposal.hostFields),
      authoritativeValues: structuredClone(authoritativeValues),
      sourceEvidence: structuredClone(proposal.sourceEvidence),
      verificationMode: 'template-match-gm-values', approvedAt: Date.now(),
    };
    if (!this.approved.has(key) && this.approved.size >= MAX_APPROVED_PROFILES) {
      throw new Error('The host has reached the approved character profile limit.');
    }
    this.approved.set(key, approved);
    this.proposals.delete(proposalId);
    return structuredClone(approved);
  }

  reject(proposalId: string): boolean { return this.proposals.delete(proposalId); }

  revoke(ownerPlayerId: string, characterId: string): boolean {
    let removed = this.approved.delete(PROFILE_KEY(ownerPlayerId, characterId));
    for (const [id, proposal] of this.proposals) {
      if (proposal.ownerPlayerId === ownerPlayerId && proposal.profile.characterId === characterId) {
        this.proposals.delete(id); removed = true;
      }
    }
    return removed;
  }

  removePlayer(ownerPlayerId: string): void {
    this.challenges.clearPlayer(ownerPlayerId);
    for (const [id, proposal] of this.proposals) if (proposal.ownerPlayerId === ownerPlayerId) this.proposals.delete(id);
    for (const [key, profile] of this.approved) if (profile.ownerPlayerId === ownerPlayerId) this.approved.delete(key);
  }

  getProposal(proposalId: string): CharacterVerificationProposal | null {
    const proposal = this.proposals.get(proposalId);
    return proposal ? structuredClone(proposal) : null;
  }
  listProposals(): CharacterVerificationProposal[] { return [...this.proposals.values()].map((item) => structuredClone(item)); }
  listApproved(ownerPlayerId?: string): ApprovedCharacterProfile[] {
    return [...this.approved.values()].filter((profile) => ownerPlayerId === undefined || profile.ownerPlayerId === ownerPlayerId).map((item) => structuredClone(item));
  }
  getApproved(ownerPlayerId: string, characterId: string): ApprovedCharacterProfile | null {
    const profile = this.approved.get(PROFILE_KEY(ownerPlayerId, characterId));
    return profile ? structuredClone(profile) : null;
  }

  exportState(): PersistedVerifiedCharacterProfilesV7 {
    return { version: 7, trustedTemplates: this.listTrustedTemplates(), proposals: this.listProposals(), approved: this.listApproved() };
  }

  restoreState(value: unknown): void {
    if (!isPersistedVerifiedCharacterProfiles(value)) throw new Error('Persisted verified character profiles are invalid.');
    this.proposals.clear(); this.approved.clear(); this.trustedTemplates.clear(); this.challenges.clear();
    if (value.version !== 5 && value.version !== 6 && value.version !== 7) {
      // Prior alpha versions trusted manually entered per-Field formulas. Re-review is
      // safer than implicitly migrating an old approval into the Template-match policy.
      return;
    }

    const oldToNewFingerprints = new Map<string, { oldFingerprint: string; newFingerprint: string }>();
    for (const stored of value.trustedTemplates) {
      const contract = isForgeTemplateRollContract(stored)
        ? stored
        : migrateLegacyForgeTemplateRollContract(stored);
      if (!contract || contract.diceSetAvailable !== true) {
        throw new Error('Persisted trusted Template catalog contains an invalid or unresolved Dice Set contract. Refresh the GM Template catalog.');
      }
      if (this.trustedTemplates.has(contract.templateId)) throw new Error('Persisted trusted Template IDs are duplicated.');
      const oldFingerprint = isForgeTemplateRollContract(stored) ? contract.fingerprint
        : (stored as Record<string, unknown>).fingerprint as string;
      this.trustedTemplates.set(contract.templateId, structuredClone(contract));
      oldToNewFingerprints.set(contract.templateId, { oldFingerprint, newFingerprint: contract.fingerprint });
    }

    const migrateFingerprint = (templateId: string, fingerprint: string): string | null => {
      const migration = oldToNewFingerprints.get(templateId);
      if (!migration) return null;
      if (fingerprint === migration.newFingerprint) return fingerprint;
      return fingerprint === migration.oldFingerprint ? migration.newFingerprint : null;
    };

    if (value.version === 6 || value.version === 7) {
      for (const proposal of value.proposals) {
        if (this.proposals.has(proposal.proposalId)) throw new Error('Persisted Template-match proposals are duplicated.');
        const nextFingerprint = migrateFingerprint(proposal.profile.templateId, proposal.profile.templateFingerprint);
        if (!nextFingerprint) continue;
        this.proposals.set(proposal.proposalId, {
          ...structuredClone(proposal),
          profile: { ...structuredClone(proposal.profile), templateFingerprint: nextFingerprint },
        });
      }
    }
    for (const legacyProfile of value.approved) {
      const profile = value.version === 5
        ? { ...(legacyProfile as Omit<ApprovedCharacterProfile, 'sourceEvidence'>), sourceEvidence: null } as ApprovedCharacterProfile
        : legacyProfile as ApprovedCharacterProfile;
      const nextFingerprint = migrateFingerprint(profile.templateId, profile.templateFingerprint);
      if (!nextFingerprint) continue;
      const key = PROFILE_KEY(profile.ownerPlayerId, profile.characterId);
      if (this.approved.has(key)) throw new Error('Persisted Template-match approvals are duplicated.');
      this.approved.set(key, { ...structuredClone(profile), templateFingerprint: nextFingerprint });
    }
  }

  clear(): void { this.proposals.clear(); this.approved.clear(); this.trustedTemplates.clear(); this.challenges.clear(); }
}

export function resolveApprovedDiceFieldFormula(
  field: ApprovedDiceFieldProfile,
  values: Readonly<Record<string, number>>,
  declaredFieldKeys: readonly string[] = [],
): string {
  const resolved = resolveForgeReferences(field.hostFormula, (path) => values[path], declaredFieldKeys, true);
  if (!resolved.ok) throw new Error(`The value for ${resolved.field} is missing or is not a safe integer.`);
  const written = splitWrittenAdvantage(resolved.formula);
  const selected = resolveConditionalDiceFormula(written.formula);
  if (!selected) throw new Error('The matched Template Dice Field has an invalid or unevaluable conditional expression.');
  const formula = `${selected}${written.requestedAdvantage ? ` ${written.requestedAdvantage === 'advantage' ? 'adv' : 'dis'}` : ''}`;
  const parsed = parseForgeDiceFormula(formula);
  if (!parsed.ok) throw new Error('The matched Template Dice Field is invalid.');
  const suffix = parsed.requestedAdvantage ? ` ${parsed.requestedAdvantage === 'advantage' ? 'adv' : 'dis'}` : '';
  return `${parsed.source}${suffix}`;
}

export interface PublicApprovedCharacterProfile {
  profileId: string;
  characterId: string;
  characterName: string;
  sourceRevision: string;
  templateId: string;
  templateName: string;
  templateFingerprint: string;
  fields: Array<{ fieldKey: string; label: string }>;
  verificationMode: 'template-match-gm-values';
  approvedAt: number;
}

export function toPublicApprovedCharacterProfile(profile: ApprovedCharacterProfile): PublicApprovedCharacterProfile {
  return {
    profileId: profile.profileId, characterId: profile.characterId, characterName: profile.characterName,
    sourceRevision: profile.sourceRevision, templateId: profile.templateId, templateName: profile.templateName,
    templateFingerprint: profile.templateFingerprint,
    fields: profile.fields.map(({ fieldKey, label }) => ({ fieldKey, label })),
    verificationMode: profile.verificationMode, approvedAt: profile.approvedAt,
  };
}

export function isPublicApprovedCharacterProfile(value: unknown): value is PublicApprovedCharacterProfile {
  if (!isRecord(value) || !hasOnlyKeys(value, ['profileId', 'characterId', 'characterName', 'sourceRevision', 'templateId', 'templateName', 'templateFingerprint', 'fields', 'verificationMode', 'approvedAt'])
    || !boundedText(value.profileId, 100) || !isOpaqueCharacterId(value.characterId)
    || !boundedText(value.characterName, 80) || !boundedText(value.sourceRevision, 128)
    || !boundedText(value.templateId, 128) || !boundedText(value.templateName, 120)
    || typeof value.templateFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.templateFingerprint)
    || !Array.isArray(value.fields) || value.fields.length > MAX_FIELDS
    || value.fields.some((field) => !isRecord(field) || !hasOnlyKeys(field, ['fieldKey', 'label'])
      || !boundedText(field.fieldKey, 100) || !boundedText(field.label, 80))
    || value.verificationMode !== 'template-match-gm-values'
    || typeof value.approvedAt !== 'number' || !Number.isFinite(value.approvedAt)) return false;
  return new Set(value.fields.map((field) => (field as { fieldKey: string }).fieldKey)).size === value.fields.length;
}

export function isPersistedVerifiedCharacterProfiles(value: unknown): value is PersistedVerifiedCharacterProfiles {
  if (!isRecord(value)) return false;
  if (value.version === 1 || value.version === 2 || value.version === 3 || value.version === 4) {
    return Array.isArray(value.proposals) && Array.isArray(value.approved);
  }
  if (value.version !== 5 && value.version !== 6 && value.version !== 7) return false;
  if (!Array.isArray(value.trustedTemplates) || value.trustedTemplates.length > MAX_TRUSTED_TEMPLATES
    || !Array.isArray(value.proposals) || value.proposals.length > MAX_PROPOSALS
    || !Array.isArray(value.approved) || value.approved.length > MAX_APPROVED_PROFILES || !value.approved.every(isApproved)) return false;
  if (value.version === 7) {
    if (!value.trustedTemplates.every((item) => isForgeTemplateRollContract(item) && item.diceSetAvailable === true)
      || !value.proposals.every(isProposal)) return false;
  } else {
    // v5/v6 stored the old fingerprint that included the local Dice Set JSON.
    // Verify those contracts before migrating them to the Template-only identity.
    if (!value.trustedTemplates.every((item) => isForgeTemplateRollContract(item)
      || migrateLegacyForgeTemplateRollContract(item) !== null)) return false;
    if (value.version === 6 && !value.proposals.every(isProposal)) return false;
    if (value.version === 5 && value.proposals.some((item) => !isLegacyV5Proposal(item))) return false;
  }
  const templateIds = value.trustedTemplates.map((item) => (item as Record<string, unknown>).templateId);
  return new Set(templateIds).size === templateIds.length;
}

function isLegacyV5Proposal(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyKeys(value, ['proposalId', 'ownerPlayerId', 'playerName', 'submittedAt', 'profile', 'hostFields', 'candidateValues'])
    || !boundedText(value.proposalId, 100) || !boundedText(value.ownerPlayerId, 128)
    || !boundedText(value.playerName, 40) || typeof value.submittedAt !== 'number' || !Number.isFinite(value.submittedAt)
    || !isRecord(value.profile) || value.profile.version !== 2 || !isOpaqueCharacterId(value.profile.characterId)
    || !boundedText(value.profile.characterName, 80) || !boundedText(value.profile.sourceRevision, 128)
    || !boundedText(value.profile.templateId, 128) || typeof value.profile.templateFingerprint !== 'string'
    || !/^[a-f0-9]{64}$/.test(value.profile.templateFingerprint) || !isRecord(value.profile.referenceValues)
    || !Array.isArray(value.hostFields) || value.hostFields.length < 1 || value.hostFields.length > MAX_FIELDS
    || !value.hostFields.every(isHostField) || !isRecord(value.candidateValues)) return false;
  const references = [...new Set((value.hostFields as ApprovedDiceFieldProfile[]).flatMap((field) => field.references))].sort();
  return isReferenceValues(value.candidateValues, references);
}
