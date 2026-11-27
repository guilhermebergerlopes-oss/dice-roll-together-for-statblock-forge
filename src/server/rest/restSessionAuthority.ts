import { randomUUID } from 'node:crypto';
import { isOpaqueCharacterId } from '../../security/opaqueCharacterId.ts';
import { parseForgeRawFormula } from '../../core/formula/parser.ts';
import { rollParsedFormula } from '../../core/formula/roller.ts';
import type { RestButton, RestChoicePick } from '../../rest/model.ts';
import {
  InMemoryRestStateRepository,
  RestTransactionCoordinator,
  type RestCommitRequest,
  type RestTransactionReceipt,
} from '../../rest/transaction.ts';
import { calculateForgeRest, restCalculationHasBlockingSkips, type RestCalculationResult } from '../../rest/engine.ts';
import { isRemoteRestProfile, isPersistedRemoteRestProfile, type RemoteRestProfile, type PersistedRemoteRestProfile } from '../../rest/remoteProfile.ts';
import { readRestButtons } from '../../rest/model.ts';
import { RestLogStore, isSharedRestLogEntry, type SharedRestLogEntry } from '../../roll-log/restModel.ts';

export interface RemoteRestRequest {
  characterId: string;
  restButtonId: string;
  picks: RestChoicePick[];
  spends: Record<string, number>;
  expectedRevision: string;
  idempotencyKey: string;
}

export interface PreparedRemoteRest {
  requestId: string;
  idempotencyKey: string;
  characterId: string;
  characterName: string;
  commitRequest: RestCommitRequest;
  calculation: Omit<RestCalculationResult, 'data'>;
  replayed: boolean;
}

export interface ForOthersParticipantDelivery {
  transactionId: string;
  parentIdempotencyKey: string;
  participantRole: 'source' | 'target';
  participantPlayerId: string;
  otherCharacterName: string;
  prepared: PreparedRemoteRest;
}

export interface PreparedForOthersRemoteRest {
  kind: 'for-others';
  transactionId: string;
  requestId: string;
  idempotencyKey: string;
  source: ForOthersParticipantDelivery;
  target: ForOthersParticipantDelivery;
}

export interface CommittedRemoteRest {
  entry: SharedRestLogEntry;
  result: {
    receipt: RestTransactionReceipt;
    calculation: Omit<RestCalculationResult, 'data'>;
    replayed: boolean;
  };
}


export interface RestStateApprovalProposal {
  proposalId: string;
  ownerPlayerId: string;
  playerName: string;
  submittedAt: number;
  reason: 'initial-approval' | 'state-changed';
  profile: RemoteRestProfile;
}

export interface RestCharacterDirectoryEntry {
  ownerPlayerId: string;
  characterId: string;
  characterName: string;
  templateId: string;
  templateFingerprint: string;
  stateApproved: boolean;
  hasForOthersActions: boolean;
}

export interface ForOthersGrant {
  grantId: string;
  sourcePlayerId: string;
  sourceCharacterId: string;
  targetPlayerId: string;
  targetCharacterId: string;
  templateId: string;
  templateFingerprint: string;
  grantedAt: number;
}

/** Read-only GM view of a prepared Rest operation that has not received all local commits. */
export interface PendingRestOperationSummary {
  kind: 'rest' | 'for-others';
  requestId: string;
  idempotencyKey: string;
  transactionId: string | null;
  createdAt: number;
  sourcePlayerId: string;
  sourceCharacterId: string;
  sourceCharacterName: string;
  sourceAcknowledged: boolean;
  sourceFailure: string | null;
  targetPlayerId: string | null;
  targetCharacterId: string | null;
  targetCharacterName: string | null;
  targetAcknowledged: boolean | null;
  targetFailure: string | null;
}

export interface PersistedRestSessionAuthorityV3 {
  version: 3;
  profiles: Array<{ playerId: string; profile: PersistedRemoteRestProfile; stateApproved: boolean }>;
  stateProposals: RestStateApprovalProposal[];
  forOthersGrants: ForOthersGrant[];
  pending: PersistedRestSessionAuthorityV2['pending'];
  completed: PersistedRestSessionAuthorityV2['completed'];
  log: SharedRestLogEntry[];
}

export interface PersistedRestSessionAuthorityV4 extends Omit<PersistedRestSessionAuthorityV3, 'version'> {
  version: 4;
  forOthersPending: PendingForOthersRest[];
}

export interface PersistedRestSessionAuthorityV2 {
  version: 2;
  profiles: Array<{ playerId: string; profile: PersistedRemoteRestProfile; stateApproved: boolean }>;
  stateProposals: RestStateApprovalProposal[];
  pending: Array<{
    ownerPlayerId: string;
    requestId: string;
    request: RemoteRestRequest;
    prepared: PreparedRemoteRest;
    result: CommittedRemoteRest['result'];
  }>;
  completed: Array<{
    idempotencyKey: string;
    ownerPlayerId: string;
    fingerprint: string;
    committed: CommittedRemoteRest;
  }>;
  log: SharedRestLogEntry[];
}

/** Legacy snapshots are accepted for recovery; their state is not silently trusted. */
export interface PersistedRestSessionAuthorityV1 {
  version: 1;
  profiles: Array<{ playerId: string; profile: PersistedRemoteRestProfile }>;
  pending: PersistedRestSessionAuthorityV2['pending'];
  completed: PersistedRestSessionAuthorityV2['completed'];
  log: SharedRestLogEntry[];
}

export type PersistedRestSessionAuthority = PersistedRestSessionAuthorityV1 | PersistedRestSessionAuthorityV2 | PersistedRestSessionAuthorityV3 | PersistedRestSessionAuthorityV4;

export class RestStateApprovalRequiredError extends Error {
  readonly proposalId: string;
  constructor(proposalId: string, message = "The GM must approve this character's initial Rest Resources and Counters before network Rest can be used.") {
    super(message);
    this.name = 'RestStateApprovalRequiredError';
    this.proposalId = proposalId;
  }
}

interface OwnedProfile {
  ownerPlayerId: string;
  profile: PersistedRemoteRestProfile;
  repository: InMemoryRestStateRepository;
  coordinator: RestTransactionCoordinator;
  stateApproved: boolean;
}

interface PendingRest {
  ownerPlayerId: string;
  requestId: string;
  request: RemoteRestRequest;
  prepared: PreparedRemoteRest;
  result: CommittedRemoteRest['result'];
  lastFailure?: string;
}

interface PendingForOthersRest {
  transactionId: string;
  ownerPlayerId: string;
  targetPlayerId: string;
  requestId: string;
  request: RemoteRestRequest;
  source: ForOthersParticipantDelivery;
  target: ForOthersParticipantDelivery;
  sourceResult: CommittedRemoteRest['result'];
  sourceAcknowledgement: RemoteRestProfile | null;
  targetAcknowledgement: RemoteRestProfile | null;
  targetRequired: boolean;
  targetActionNames: string[];
  sourceFailure?: string;
  targetFailure?: string;
}

function clone<T>(value: T): T { return structuredClone(value); }
function profileKey(playerId: string, characterId: string): string { return `${playerId}\u0000${characterId}`; }
function forOthersGrantKey(sourcePlayerId: string, sourceCharacterId: string, targetPlayerId: string, targetCharacterId: string): string { return `${sourcePlayerId}\u0000${sourceCharacterId}\u0000${targetPlayerId}\u0000${targetCharacterId}`; }
function isForOthersGrant(value: unknown): value is ForOthersGrant {
  if (!isRecord(value)) return false;
  return validText(value.grantId, 128) && validText(value.sourcePlayerId, 128) && isOpaqueCharacterId(value.sourceCharacterId)
    && validText(value.targetPlayerId, 128) && isOpaqueCharacterId(value.targetCharacterId)
    && value.sourcePlayerId !== value.targetPlayerId && value.sourceCharacterId !== value.targetCharacterId && validText(value.templateId, 128)
    && typeof value.templateFingerprint === 'string' && /^[a-f0-9]{64}$/i.test(value.templateFingerprint)
    && typeof value.grantedAt === 'number' && Number.isFinite(value.grantedAt);
}
function validText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}
function requestFingerprint(request: RemoteRestRequest): string {
  return JSON.stringify({
    characterId: request.characterId,
    restButtonId: request.restButtonId,
    picks: request.picks,
    spends: Object.fromEntries(Object.entries(request.spends).sort(([a], [b]) => a.localeCompare(b))),
    expectedRevision: request.expectedRevision,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isRemoteRestRequest(value: unknown): value is RemoteRestRequest {
  if (!isRecord(value) || !validText(value.characterId, 2048) || !validText(value.restButtonId, 128)
    || !validText(value.expectedRevision, 128) || !validText(value.idempotencyKey, 128)
    || !Array.isArray(value.picks) || value.picks.length > 48 || !isRecord(value.spends)) return false;
  if (Object.keys(value.spends).length > 128 || Object.entries(value.spends).some(([key, amount]) =>
    key.length < 1 || key.length > 96 || !Number.isSafeInteger(amount) || Number(amount) < 0 || Number(amount) > 1_000_000)) return false;
  return value.picks.every((pick) => isRecord(pick)
    && typeof pick.choice === 'string' && pick.choice.length > 0 && pick.choice.length <= 100
    && typeof pick.action === 'string' && pick.action.length > 0 && pick.action.length <= 100
    && (pick.forOther === undefined || pick.forOther === true)
    && (pick.targetCharacterName === undefined && pick.targetPlayerName === undefined)
    && (pick.targetCharacterId === undefined || (pick.forOther === true && isOpaqueCharacterId(pick.targetCharacterId)))
    && (pick.forOther === true || pick.targetCharacterId === undefined));
}

function isCalculation(value: unknown): value is CommittedRemoteRest['result']['calculation'] {
  return isRecord(value) && Array.isArray(value.resourceChanges)
    && Array.isArray(value.counterChanges) && Array.isArray(value.formulaRolls)
    && Array.isArray(value.skipped);
}

function isPreparedRemoteRest(value: unknown): value is PreparedRemoteRest {
  if (!isRecord(value) || !validText(value.requestId, 100) || !validText(value.idempotencyKey, 128)
    || !validText(value.characterId, 2048) || !validText(value.characterName, 80)
    || typeof value.replayed !== 'boolean' || !isCalculation(value.calculation)
    || !isRecord(value.commitRequest)) return false;
  const commit = value.commitRequest;
  return commit.idempotencyKey === value.idempotencyKey
    && commit.characterId === value.characterId
    && typeof commit.expectedRevision === 'string'
    && isRecord(commit.nextData) && isRecord(commit.event);
}

function isForOthersDelivery(value: unknown, role: 'source' | 'target'): value is ForOthersParticipantDelivery {
  return isRecord(value) && validText(value.transactionId, 128) && validText(value.parentIdempotencyKey, 128)
    && value.participantRole === role && validText(value.participantPlayerId, 128)
    && validText(value.otherCharacterName, 80) && isPreparedRemoteRest(value.prepared);
}

function isPendingForOthersRest(value: unknown): value is PendingForOthersRest {
  if (!isRecord(value) || !validText(value.transactionId, 128) || !validText(value.ownerPlayerId, 128)
    || !validText(value.targetPlayerId, 128) || value.ownerPlayerId === value.targetPlayerId
    || !validText(value.requestId, 100) || !isRemoteRestRequest(value.request)
    || !isForOthersDelivery(value.source, 'source') || !isForOthersDelivery(value.target, 'target')
    || !isRecord(value.sourceResult) || !isRestTransactionReceipt(value.sourceResult.receipt)
    || !isCalculation(value.sourceResult.calculation) || typeof value.sourceResult.replayed !== 'boolean'
    || (value.sourceAcknowledgement !== null && !isRemoteRestProfile(value.sourceAcknowledgement))
    || (value.targetAcknowledgement !== null && !isRemoteRestProfile(value.targetAcknowledgement))
    || value.targetRequired !== true || !Array.isArray(value.targetActionNames)
    || value.targetActionNames.length > 8 || value.targetActionNames.some((name) => typeof name !== 'string' || name.length > 100)
    || (value.sourceFailure !== undefined && (typeof value.sourceFailure !== 'string' || value.sourceFailure.length > 240))
    || (value.targetFailure !== undefined && (typeof value.targetFailure !== 'string' || value.targetFailure.length > 240))) return false;
  const request = value.request as RemoteRestRequest;
  const source = value.source as ForOthersParticipantDelivery;
  const target = value.target as ForOthersParticipantDelivery;
  return source.transactionId === value.transactionId && target.transactionId === value.transactionId
    && source.parentIdempotencyKey === request.idempotencyKey && target.parentIdempotencyKey === request.idempotencyKey
    && source.participantPlayerId === value.ownerPlayerId && target.participantPlayerId === value.targetPlayerId
    && source.prepared.idempotencyKey === request.idempotencyKey
    && source.prepared.characterId === request.characterId
    && target.prepared.idempotencyKey !== request.idempotencyKey
    && target.prepared.characterId !== request.characterId
    && request.picks.some((pick) => pick.forOther === true && pick.targetCharacterId === target.prepared.characterId)
    && value.sourceResult.receipt.idempotencyKey === request.idempotencyKey
    && value.sourceResult.receipt.characterId === request.characterId;
}

function isRestTransactionReceipt(value: unknown): value is RestTransactionReceipt {
  if (!isRecord(value) || !validText(value.idempotencyKey, 128) || !validText(value.characterId, 2048)
    || !validText(value.revision, 128) || typeof value.committedAt !== 'string' || !Number.isFinite(Date.parse(value.committedAt))
    || !isRecord(value.event)) return false;
  const event = value.event;
  return event.id === value.idempotencyKey && event.type === 'rest.completed'
    && event.characterId === value.characterId && validText(event.actorId, 128)
    && validText(event.buttonId, 128) && validText(event.buttonName, 100)
    && Array.isArray(event.picks) && event.picks.length <= 48 && isRecord(event.spends)
    && Array.isArray(event.resourceChanges) && Array.isArray(event.counterChanges)
    && Array.isArray(event.formulaRolls) && Array.isArray(event.skipped)
    && typeof event.createdAt === 'string' && Number.isFinite(Date.parse(event.createdAt));
}

function isCommittedRemoteRest(value: unknown): value is CommittedRemoteRest {
  if (!isRecord(value) || !isSharedRestLogEntry(value.entry) || !isRecord(value.result)
    || !isRestTransactionReceipt(value.result.receipt) || !isCalculation(value.result.calculation)
    || typeof value.result.replayed !== 'boolean') return false;
  return value.result.receipt.idempotencyKey === value.entry.idempotencyKey;
}


function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

function sameJson(left: unknown, right: unknown): boolean { return stableJson(left) === stableJson(right); }

function sameRestState(left: PersistedRemoteRestProfile, right: RemoteRestProfile): boolean {
  return left.version === 2 && left.templateId === right.templateId
    && left.templateFingerprint === right.templateFingerprint
    && (left.restFingerprint === undefined || left.restFingerprint === right.restFingerprint)
    && sameJson(left.snapshot.data, right.snapshot.data)
    && sameJson(left.numericFields, right.numericFields);
}

function isRestStateApprovalProposal(value: unknown): value is RestStateApprovalProposal {
  if (!isRecord(value) || !validText(value.proposalId, 128) || !validText(value.ownerPlayerId, 128)
    || !validText(value.playerName, 40) || typeof value.submittedAt !== 'number' || !Number.isFinite(value.submittedAt)
    || (value.reason !== 'initial-approval' && value.reason !== 'state-changed') || !isRemoteRestProfile(value.profile)) return false;
  return true;
}

/** Session-scoped Rest authority. Initial and changed Resource/Counter state must be confirmed by the GM. */
export class RestSessionAuthority {
  private readonly profiles = new Map<string, OwnedProfile>();
  private readonly stateProposals = new Map<string, RestStateApprovalProposal>();
  private readonly pending = new Map<string, PendingRest>();
  private readonly forOthersPending = new Map<string, PendingForOthersRest>();
  private readonly completed = new Map<string, { ownerPlayerId: string; fingerprint: string; committed: CommittedRemoteRest }>();
  private readonly activeByProfile = new Map<string, string>();
  private readonly forOthersGrants = new Map<string, ForOthersGrant>();
  private readonly log = new RestLogStore();

  /** Returns only minimal metadata for GM permission management; no Field values or Vault paths. */
  getCharacterDirectory(): RestCharacterDirectoryEntry[] {
    return [...this.profiles.values()].flatMap((owned) => {
      // Legacy v1 snapshots remain recoverable for pending Rest receipts but cannot
      // participate in new Template-matched character permissions.
      if (owned.profile.version !== 2) return [];
      const parsed = readRestButtons(owned.profile.snapshot.template.recovery);
      const hasForOthersActions = parsed.buttons.some((button) => button.choices?.some((choice) => choice.actions.some((action) => action.forOthers === true)));
      return [{
        ownerPlayerId: owned.ownerPlayerId,
        characterId: owned.profile.characterId,
        characterName: owned.profile.characterName,
        templateId: owned.profile.templateId,
        templateFingerprint: owned.profile.templateFingerprint,
        stateApproved: owned.stateApproved,
        hasForOthersActions,
      }];
    }).sort((a, b) => a.characterName.localeCompare(b.characterName));
  }

  /** Opaque aliases for this player's characters whose current Rest state was approved by the GM. */
  getApprovedCharacterIds(playerId: string): string[] {
    if (!validText(playerId, 128)) return [];
    return [...this.profiles.entries()]
      .filter(([, owned]) => owned.ownerPlayerId === playerId && owned.profile.version === 2 && owned.stateApproved)
      .map(([, owned]) => owned.profile.characterId)
      .sort();
  }

  /**
   * Campaign entry codes restore roster identity, not approval of the current character sheet.
   * Require fresh GM review for all idle Rest profiles when a campaign player joins a new host
   * session. Profiles participating in a prepared transaction stay approved until that exact
   * transaction can be recovered and acknowledged.
   */
  requireFreshApprovalForPlayer(playerId: string): void {
    if (!validText(playerId, 128)) throw new Error('The campaign player identity is invalid.');
    for (const [key, owned] of this.profiles) {
      if (owned.ownerPlayerId === playerId && !this.activeByProfile.has(key)) owned.stateApproved = false;
    }
    for (const [proposalId, proposal] of this.stateProposals) {
      if (proposal.ownerPlayerId === playerId) this.stateProposals.delete(proposalId);
    }
    for (const [grantId, grant] of this.forOthersGrants) {
      if (grant.sourcePlayerId === playerId || grant.targetPlayerId === playerId) this.forOthersGrants.delete(grantId);
    }
  }

  listForOthersGrants(): ForOthersGrant[] {
    return [...this.forOthersGrants.values()].map((grant) => clone(grant));
  }

  /** GM-only API: grant or revoke one source-character -> beneficiary-character relationship. */
  setForOthersGrant(sourcePlayerId: string, sourceCharacterId: string, targetCharacterId: string, enabled: boolean): ForOthersGrant | null {
    if (!validText(sourcePlayerId, 128) || !isOpaqueCharacterId(sourceCharacterId)
      || !isOpaqueCharacterId(targetCharacterId) || sourceCharacterId === targetCharacterId || typeof enabled !== 'boolean') {
      throw new Error('The For Others permission request is invalid.');
    }
    if (!enabled) {
      // Revocation must remain possible even after a profile becomes unapproved or is removed.
      // Never make a safety action depend on the validity of the records being revoked.
      for (const [key, grant] of this.forOthersGrants) {
        if (grant.sourcePlayerId === sourcePlayerId && grant.sourceCharacterId === sourceCharacterId && grant.targetCharacterId === targetCharacterId) {
          this.forOthersGrants.delete(key);
        }
      }
      return null;
    }
    const source = this.profiles.get(profileKey(sourcePlayerId, sourceCharacterId));
    const targetEntry = [...this.profiles.values()].find((owned) => owned.profile.characterId === targetCharacterId);
    if (!source || !source.stateApproved || source.profile.version !== 2) throw new Error('The source character must have an approved Rest state.');
    if (!targetEntry || !targetEntry.stateApproved || targetEntry.profile.version !== 2) throw new Error('The target character must have an approved Rest state.');
    if (targetEntry.ownerPlayerId === sourcePlayerId) throw new Error('For Others permissions must target a character owned by another player.');
    if (source.profile.templateId !== targetEntry.profile.templateId
      || source.profile.templateFingerprint !== targetEntry.profile.templateFingerprint) {
      throw new Error('For Others currently requires both characters to use the same GM-matched Template and execution fingerprint.');
    }
    const parsed = readRestButtons(source.profile.snapshot.template.recovery);
    if (parsed.issues.length || !parsed.buttons.some((button) => button.choices?.some((choice) => choice.actions.some((action) => action.forOthers === true)))) {
      throw new Error('The source Template has no valid Rest action marked May be taken for another character.');
    }
    const key = forOthersGrantKey(sourcePlayerId, sourceCharacterId, targetEntry.ownerPlayerId, targetCharacterId);
    const grant: ForOthersGrant = {
      grantId: randomUUID(), sourcePlayerId, sourceCharacterId,
      targetPlayerId: targetEntry.ownerPlayerId, targetCharacterId,
      templateId: source.profile.templateId,
      templateFingerprint: source.profile.templateFingerprint,
      grantedAt: Date.now(),
    };
    this.forOthersGrants.set(key, grant);
    return clone(grant);
  }

  /** Only explicitly granted, GM-approved, other-player characters are disclosed to the client. */
  listForOthersTargets(sourcePlayerId: string, sourceCharacterId: string): Array<{ characterId: string; characterName: string; ownerPlayerId: string }> {
    const source = this.profiles.get(profileKey(sourcePlayerId, sourceCharacterId));
    if (!source || !source.stateApproved || source.profile.version !== 2) return [];
    const targets: Array<{ characterId: string; characterName: string; ownerPlayerId: string }> = [];
    for (const grant of this.forOthersGrants.values()) {
      if (grant.sourcePlayerId !== sourcePlayerId || grant.sourceCharacterId !== sourceCharacterId) continue;
      const target = this.profiles.get(profileKey(grant.targetPlayerId, grant.targetCharacterId));
      if (!target || !target.stateApproved || target.profile.version !== 2 || target.profile.templateId !== source.profile.templateId
        || target.profile.templateFingerprint !== source.profile.templateFingerprint
        || grant.templateId !== source.profile.templateId || grant.templateFingerprint !== source.profile.templateFingerprint) continue;
      targets.push({ characterId: grant.targetCharacterId, characterName: target.profile.characterName, ownerPlayerId: grant.targetPlayerId });
    }
    return targets.sort((a, b) => a.characterName.localeCompare(b.characterName));
  }

  /** Removes stale profiles when the GM's trusted Template catalog changes. Pending Rest commits block removal. */
  pruneProfilesAgainstTemplates(
    restFingerprints: ReadonlyMap<string, string>,
    executionFingerprints: ReadonlyMap<string, string> = restFingerprints,
  ): number {
    const matchesCurrentTemplate = (profile: PersistedRemoteRestProfile): boolean => {
      if (profile.version !== 2) return false;
      // New profiles use the Rest-only signature. Profiles saved by older releases
      // fall back to their original full execution fingerprint until re-synchronized.
      const expected = profile.restFingerprint === undefined
        ? executionFingerprints.get(profile.templateId)
        : restFingerprints.get(profile.templateId);
      const actual = profile.restFingerprint ?? profile.templateFingerprint;
      return expected !== undefined && expected === actual;
    };
    const stale: string[] = [];
    for (const [key, proposal] of this.stateProposals) {
      if (!matchesCurrentTemplate(proposal.profile)) this.stateProposals.delete(key);
    }
    for (const [key, owned] of this.profiles) {
      if (matchesCurrentTemplate(owned.profile)) continue;
      // Keep a legacy/stale profile only while an already-prepared Rest must be acknowledged.
      // prepare() blocks new transactions against it; after the pending commit is acknowledged,
      // the v2 profile replaces it or a later catalog sync removes it.
      if (this.activeByProfile.has(key)) continue;
      stale.push(key);
    }
    for (const key of stale) this.profiles.delete(key);
    this.pruneForOthersGrants();
    return stale.length;
  }

  private pruneForOthersGrants(): void {
    for (const [key, grant] of this.forOthersGrants) {
      const source = this.profiles.get(profileKey(grant.sourcePlayerId, grant.sourceCharacterId));
      const target = this.profiles.get(profileKey(grant.targetPlayerId, grant.targetCharacterId));
      if (!source?.stateApproved || source.profile.version !== 2 || !target?.stateApproved || target.profile.version !== 2 || source.profile.templateId !== grant.templateId
        || target.profile.templateId !== grant.templateId || source.profile.templateFingerprint !== grant.templateFingerprint
        || target.profile.templateFingerprint !== grant.templateFingerprint) this.forOthersGrants.delete(key);
    }
  }

  syncProfile(playerId: string, profile: unknown, playerName = 'Player'): RemoteRestProfile {
    if (!validText(playerId, 128) || !isRemoteRestProfile(profile)
      || typeof profile.restFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(profile.restFingerprint)) {
      throw new Error('The Rest profile is invalid or exceeds the supported privacy/size limits.');
    }
    const key = profileKey(playerId, profile.characterId);
    if (this.activeByProfile.has(key)) throw new Error('This character has a Rest awaiting local confirmation. Finish or recover it before syncing another profile revision.');
    const profileAliasCollision = [...this.profiles.entries()].some(([otherKey, owned]) => otherKey !== key && owned.profile.characterId === profile.characterId);
    const proposalAliasCollision = [...this.stateProposals.entries()].some(([otherKey, proposal]) => otherKey !== key && proposal.profile.characterId === profile.characterId);
    if (profileAliasCollision || proposalAliasCollision) throw new Error('This opaque character ID is already claimed by another player profile or pending proposal. Refresh the local character alias before syncing.');

    const existing = this.profiles.get(key);
    if (!existing || !existing.stateApproved) {
      const proposal = this.queueStateProposal(playerId, playerName, profile, existing ? 'state-changed' : 'initial-approval');
      throw new RestStateApprovalRequiredError(proposal.proposalId);
    }
    if (existing.profile.version !== 2 || existing.profile.templateId !== profile.templateId
      || existing.profile.templateFingerprint !== profile.templateFingerprint
      || (existing.profile.restFingerprint !== undefined && existing.profile.restFingerprint !== profile.restFingerprint)) {
      const proposal = this.queueStateProposal(playerId, playerName, profile, 'state-changed');
      existing.stateApproved = false;
      this.pruneForOthersGrants();
      throw new RestStateApprovalRequiredError(proposal.proposalId, 'The Rest Template or character state changed. The GM must review the new state before further Rest actions.');
    }
    if (!sameRestState(existing.profile, profile)) {
      const proposal = this.queueStateProposal(playerId, playerName, profile, 'state-changed');
      existing.stateApproved = false;
      this.pruneForOthersGrants();
      throw new RestStateApprovalRequiredError(proposal.proposalId, "The character's Resources, Counters or Rest reference values differ from the GM-approved state. The GM must review the changes.");
    }

    // Only the source revision and display name may advance here. The state values remain the
    // host-approved snapshot and are never overwritten by a fresh client profile.
    const updatedProfile: PersistedRemoteRestProfile = {
      ...clone(existing.profile),
      characterName: profile.characterName,
      restFingerprint: profile.restFingerprint,
      snapshot: { ...clone(existing.profile.snapshot), revision: profile.snapshot.revision },
    };
    existing.profile = updatedProfile;
    this.stateProposals.delete(key);
    return clone(updatedProfile as RemoteRestProfile);
  }

  private queueStateProposal(
    playerId: string,
    playerName: string,
    profile: RemoteRestProfile,
    reason: RestStateApprovalProposal['reason'],
  ): RestStateApprovalProposal {
    const key = profileKey(playerId, profile.characterId);
    const current = this.stateProposals.get(key);
    if (current && current.profile.snapshot.revision === profile.snapshot.revision
      && current.profile.templateFingerprint === profile.templateFingerprint
      && (current.profile.restFingerprint === undefined || current.profile.restFingerprint === profile.restFingerprint)
      && sameJson(current.profile.snapshot.data, profile.snapshot.data)
      && sameJson(current.profile.numericFields, profile.numericFields)) return clone(current);
    const proposal: RestStateApprovalProposal = {
      proposalId: `rest-state-${randomUUID()}`,
      ownerPlayerId: playerId,
      playerName: playerName.slice(0, 40),
      submittedAt: Date.now(),
      reason,
      profile: clone(profile),
    };
    this.stateProposals.set(key, proposal);
    return clone(proposal);
  }

  listStateProposals(): RestStateApprovalProposal[] {
    return [...this.stateProposals.values()].map((proposal) => clone(proposal));
  }

  approveStateProposal(proposalId: string): RemoteRestProfile {
    const match = [...this.stateProposals.entries()].find(([, proposal]) => proposal.proposalId === proposalId);
    if (!match) throw new Error('This Rest state proposal is no longer pending.');
    const [key, proposal] = match;
    if (this.activeByProfile.has(key)) throw new Error('This character has a Rest awaiting confirmation and cannot change its approved state yet.');
    const aliasCollision = [...this.profiles.entries()].some(([otherKey, owned]) => otherKey !== key && owned.profile.characterId === proposal.profile.characterId)
      || [...this.stateProposals.entries()].some(([otherKey, other]) => otherKey !== key && other.profile.characterId === proposal.profile.characterId);
    if (aliasCollision) throw new Error('This opaque character ID is already claimed by another player profile or pending proposal. The GM must ask the player to refresh the local character alias.');
    const owned = this.createOwnedProfile(proposal.ownerPlayerId, proposal.profile, undefined, true);
    this.profiles.set(key, owned);
    this.stateProposals.delete(key);
    this.pruneForOthersGrants();
    return clone(owned.profile as RemoteRestProfile);
  }

  rejectStateProposal(proposalId: string): boolean {
    const match = [...this.stateProposals.entries()].find(([, proposal]) => proposal.proposalId === proposalId);
    if (!match) return false;
    this.stateProposals.delete(match[0]);
    return true;
  }

  private createOwnedProfile(
    playerId: string,
    profile: PersistedRemoteRestProfile,
    data?: Record<string, unknown>,
    stateApproved = false,
  ): OwnedProfile {
    const repository = new InMemoryRestStateRepository();
    repository.seed({ ...clone(profile.snapshot), data: clone(data ?? profile.snapshot.data) });
    const coordinator = new RestTransactionCoordinator(repository, {
      authorize: async (actorId, characterId) => actorId === playerId && characterId === profile.characterId,
      resolveNumericField: (fieldKey) => {
        const value = profile.numericFields[fieldKey];
        return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000_000 ? value : null;
      },
      roll: (formula) => {
        const parsed = parseForgeRawFormula(formula);
        if (!parsed.ok) return null;
        try { return rollParsedFormula(parsed).total; } catch { return null; }
      },
    });
    return { ownerPlayerId: playerId, profile: clone(profile), repository, coordinator, stateApproved };
  }

  async prepare(playerId: string, requestId: string, request: RemoteRestRequest): Promise<PreparedRemoteRest | PreparedForOthersRemoteRest | CommittedRemoteRest | { pending: true; prepared: PreparedRemoteRest }> {
    if (!validText(playerId, 128) || !validText(requestId, 100)
      || !validText(request.characterId, 2048) || !validText(request.restButtonId, 128)
      || !validText(request.expectedRevision, 128) || !validText(request.idempotencyKey, 128)
      || !Array.isArray(request.picks) || request.picks.length > 48
      || !request.spends || typeof request.spends !== 'object' || Array.isArray(request.spends)) {
      throw new Error('The Rest request is invalid.');
    }
    const fingerprint = requestFingerprint(request);
    const completed = this.completed.get(request.idempotencyKey);
    if (completed) {
      if (completed.ownerPlayerId !== playerId || completed.fingerprint !== fingerprint) throw new Error('This Rest idempotency key was already used for a different request.');
      return clone(completed.committed);
    }
    const waiting = this.pending.get(request.idempotencyKey);
    if (waiting) {
      if (waiting.ownerPlayerId !== playerId || requestFingerprint(waiting.request) !== fingerprint) throw new Error('This Rest idempotency key is already awaiting a different operation.');
      // A client may retry after its request timed out while the host kept the prepared
      // transaction. Rebind the prepared response to the latest request ID so the client
      // can safely resume the same idempotent operation.
      waiting.requestId = requestId;
      waiting.prepared = { ...waiting.prepared, requestId };
      return { pending: true, prepared: clone(waiting.prepared) };
    }

    const waitingForOthers = this.forOthersPending.get(request.idempotencyKey);
    if (waitingForOthers) {
      if (waitingForOthers.ownerPlayerId !== playerId || requestFingerprint(waitingForOthers.request) !== fingerprint) {
        throw new Error('This Rest idempotency key is already awaiting a different coordinated For Others operation.');
      }
      waitingForOthers.requestId = requestId;
      waitingForOthers.source.prepared = { ...waitingForOthers.source.prepared, requestId };
      return this.toPreparedForOthers(waitingForOthers);
    }

    if (request.picks.some((pick) => pick.forOther === true)) {
      return this.prepareForOthers(playerId, requestId, request);
    }

    const key = profileKey(playerId, request.characterId);
    const owned = this.profiles.get(key);
    if (!owned && this.stateProposals.has(key)) {
      throw new Error("The GM must approve this character's initial Resources and Counters before network Rest can be used.");
    }
    if (!owned || owned.ownerPlayerId !== playerId) throw new Error('Sync your own Forge character before requesting its Rest.');
    if (!owned.stateApproved) throw new Error("The GM must approve this character's current Resources and Counters before network Rest can be used.");
    if (owned.profile.version !== 2) throw new Error('This Rest profile predates Template matching. Sync the character again before starting a new Rest.');
    const sourceProfile = owned.profile;
    if (sourceProfile.snapshot.revision !== request.expectedRevision) throw new Error('The character changed after its Rest profile was synced. Reload the Rest screen and try again.');
    if (this.activeByProfile.has(key)) throw new Error('A Rest transaction for this character is already awaiting confirmation.');

    const parsedButtons = readRestButtons(owned.profile.snapshot.template.recovery);
    const selectedButton = parsedButtons.buttons.find((button) => button.id === request.restButtonId);
    if (!selectedButton || parsedButtons.issues.length) throw new Error('The selected Rest button is not valid in the approved GM Template.');
    const resolvedPicks = request.picks.map((pick) => {
      if (pick.forOther !== true) return clone(pick);
      if (!pick.targetCharacterId) throw new Error('Choose a GM-authorized target character for every For Others action.');
      const choice = selectedButton.choices?.find((item) => item.id === pick.choice);
      const action = choice?.actions.find((item) => item.id === pick.action);
      if (!action?.forOthers) throw new Error('The selected action is not marked May be taken for another character in the trusted Template.');
      const target = [...this.profiles.values()].find((item) => item.profile.characterId === pick.targetCharacterId);
      if (!target || !target.stateApproved || target.profile.version !== 2 || target.ownerPlayerId === playerId) throw new Error('The selected target is not another player’s GM-approved character.');
      if (target.profile.templateId !== sourceProfile.templateId || target.profile.templateFingerprint !== sourceProfile.templateFingerprint) {
        throw new Error('The target character no longer matches the source character’s GM-approved Template.');
      }
      const grantKey = forOthersGrantKey(playerId, request.characterId, target.ownerPlayerId, pick.targetCharacterId);
      const grant = this.forOthersGrants.get(grantKey);
      if (!grant || grant.templateFingerprint !== sourceProfile.templateFingerprint) throw new Error('The GM has not authorized this character to receive this For Others action.');
      return { ...clone(pick), targetCharacterName: target.profile.characterName };
    });
    const result = await owned.coordinator.execute({
      actorId: playerId,
      characterId: request.characterId,
      buttonId: request.restButtonId,
      idempotencyKey: request.idempotencyKey,
      picks: resolvedPicks,
      spends: request.spends,
    });
    const after = await owned.repository.readCharacter(request.characterId);
    if (!after) throw new Error('The host could not read the prepared Rest state.');
    const commitRequest: RestCommitRequest = {
      idempotencyKey: request.idempotencyKey,
      characterId: request.characterId,
      expectedRevision: request.expectedRevision,
      nextData: after.data,
      event: result.receipt.event,
    };
    const prepared: PreparedRemoteRest = {
      requestId,
      idempotencyKey: request.idempotencyKey,
      characterId: request.characterId,
      characterName: owned.profile.characterName,
      commitRequest,
      calculation: result.calculation,
      replayed: result.replayed,
    };
    if (new TextEncoder().encode(JSON.stringify(prepared)).length > 13 * 1024) {
      throw new Error('The prepared Rest changes are too large to transmit. Reduce the number of affected Resources or Counters.');
    }
    this.pending.set(request.idempotencyKey, {
      ownerPlayerId: playerId,
      requestId,
      request: clone(request),
      prepared,
      result: { receipt: result.receipt, calculation: result.calculation, replayed: result.replayed },
    });
    this.activeByProfile.set(key, request.idempotencyKey);
    return clone(prepared);
  }

  private toPreparedForOthers(pending: PendingForOthersRest): PreparedForOthersRemoteRest {
    return {
      kind: 'for-others',
      transactionId: pending.transactionId,
      requestId: pending.requestId,
      idempotencyKey: pending.request.idempotencyKey,
      source: clone(pending.source),
      target: clone(pending.target),
    };
  }

  /**
   * Prepares a two-character Rest operation. The source button's direct rules and ordinary
   * picks run against the source. Each For Others action runs against the recipient's own
   * approved state. Spend rules inside a target action are rejected for now: Forge does not
   * declare a payer policy, so this implementation never guesses which character pays.
   */
  private async prepareForOthers(
    playerId: string,
    requestId: string,
    request: RemoteRestRequest,
  ): Promise<PreparedForOthersRemoteRest> {
    const sourceKey = profileKey(playerId, request.characterId);
    const source = this.profiles.get(sourceKey);
    if (!source || !source.stateApproved || source.profile.version !== 2) {
      throw new Error('Sync and obtain GM approval for the source character before using For Others.');
    }
    const sourceProfile = source.profile;
    if (sourceProfile.snapshot.revision !== request.expectedRevision) {
      throw new Error('The source character changed after its Rest profile was synchronized. Reload Rest and try again.');
    }
    if (this.activeByProfile.has(sourceKey)) throw new Error('The source character already has a Rest transaction awaiting confirmation.');

    const targetIds = [...new Set(request.picks.filter((pick) => pick.forOther === true).map((pick) => pick.targetCharacterId ?? ''))];
    if (targetIds.length !== 1 || !isOpaqueCharacterId(targetIds[0])) {
      throw new Error('A coordinated For Others Rest must target exactly one approved recipient character. Select one recipient for all For Others actions in this Rest.');
    }
    const targetCharacterId = targetIds[0]!;
    const targetEntry = [...this.profiles.values()].find((owned) => owned.profile.characterId === targetCharacterId);
    if (!targetEntry || !targetEntry.stateApproved || targetEntry.profile.version !== 2 || targetEntry.ownerPlayerId === playerId) {
      throw new Error('The selected recipient must be another player’s GM-approved character.');
    }
    const targetProfile = targetEntry.profile;
    const targetKey = profileKey(targetEntry.ownerPlayerId, targetCharacterId);
    if (this.activeByProfile.has(targetKey)) throw new Error('The recipient character already has another Rest transaction awaiting confirmation.');
    if (targetProfile.snapshot.revision.length === 0) throw new Error('The recipient character has no valid Forge revision.');
    if (targetProfile.templateId !== sourceProfile.templateId
      || targetProfile.templateFingerprint !== sourceProfile.templateFingerprint) {
      throw new Error('The recipient no longer matches the source character’s GM-approved Template and execution fingerprint.');
    }

    const sourceParsed = readRestButtons(sourceProfile.snapshot.template.recovery);
    const targetParsed = readRestButtons(targetProfile.snapshot.template.recovery);
    const sourceButton = sourceParsed.buttons.find((button) => button.id === request.restButtonId);
    const targetButton = targetParsed.buttons.find((button) => button.id === request.restButtonId);
    if (sourceParsed.issues.length || targetParsed.issues.length || !sourceButton || !targetButton) {
      throw new Error('The Rest button is not valid in both GM-matched Templates.');
    }

    const targetPicks = request.picks.filter((pick) => pick.forOther === true);
    const sourcePicks = request.picks.map((pick) => {
      if (pick.forOther !== true) return clone(pick);
      const choice = sourceButton.choices?.find((item) => item.id === pick.choice);
      const action = choice?.actions.find((item) => item.id === pick.action);
      if (!action?.forOthers) throw new Error('The selected action is not marked May be taken for another character in the trusted Template.');
      const grantKey = forOthersGrantKey(playerId, request.characterId, targetEntry.ownerPlayerId, targetCharacterId);
      const grant = this.forOthersGrants.get(grantKey);
      if (!grant || grant.templateId !== sourceProfile.templateId || grant.templateFingerprint !== sourceProfile.templateFingerprint) {
        throw new Error('The GM has not authorized this character (source/recipient pair).');
      }
      return { ...clone(pick), targetCharacterName: targetProfile.characterName };
    });

    const selectedTargetActions = targetPicks.map((pick) => {
      const choice = targetButton.choices?.find((item) => item.id === pick.choice);
      const action = choice?.actions.find((item) => item.id === pick.action);
      if (!action?.forOthers) throw new Error('A selected recipient action no longer exists or is not marked For Others in the GM Template.');
      if (action.rules.some((rule) => rule.does === 'spend')) {
        throw new Error(`The For Others action “${action.name}” contains Spend rules. Cross-character Spend is disabled until the Template defines an explicit payer; no character was charged.`);
      }
      return { pick, action };
    });
    if (targetPicks.length === 0 || selectedTargetActions.length !== targetPicks.length) {
      throw new Error('Select at least one valid For Others action.');
    }

    const targetActionsByChoice = new Map<string, Map<string, typeof selectedTargetActions[number]['action']>>();
    const targetCountsByChoice = new Map<string, number>();
    for (const { pick, action } of selectedTargetActions) {
      const actions = targetActionsByChoice.get(pick.choice) ?? new Map();
      actions.set(action.id, clone(action));
      targetActionsByChoice.set(pick.choice, actions);
      targetCountsByChoice.set(pick.choice, (targetCountsByChoice.get(pick.choice) ?? 0) + 1);
    }
    const syntheticChoices = (targetButton.choices ?? []).flatMap((choice) => {
      const actions = targetActionsByChoice.get(choice.id);
      if (!actions) return [];
      const count = targetCountsByChoice.get(choice.id) ?? 0;
      return [{ ...clone(choice), min: 0, max: count, repeat: true as const, actions: [...actions.values()] }];
    });
    const targetOnlyButton: RestButton = { ...clone(targetButton), rules: [], choices: syntheticChoices };
    const targetOnlyPicks: RestChoicePick[] = targetPicks.map(({ choice, action }) => ({ choice, action }));

    // Roll and calculate both sides before either player is asked to write locally.
    // The source coordinator uses the source host ledger; the target rules use the recipient ledger.
    const sourceResult = await source.coordinator.execute({
      actorId: playerId,
      characterId: request.characterId,
      buttonId: request.restButtonId,
      idempotencyKey: request.idempotencyKey,
      picks: sourcePicks,
      spends: request.spends,
    });
    try {
      const targetSnapshot = await targetEntry.repository.readCharacter(targetCharacterId);
      if (!targetSnapshot) throw new Error('The host could not load the approved recipient Rest state.');
      const targetCalculation = calculateForgeRest({
        template: targetSnapshot.template,
        data: targetSnapshot.data,
        button: targetOnlyButton,
        picks: targetOnlyPicks,
        spends: {},
        resolveNumericField: (fieldKey) => {
          const value = targetProfile.numericFields[fieldKey];
          return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000_000 ? value : null;
        },
        roll: (formula) => {
          const parsed = parseForgeRawFormula(formula);
          if (!parsed.ok) return null;
          try { return rollParsedFormula(parsed).total; } catch { return null; }
        },
      });
      if (restCalculationHasBlockingSkips(targetCalculation)) {
        const reasons = [...new Set(targetCalculation.skipped.map((skip) => `${skip.field || skip.ref}: ${skip.reason}${skip.reference ? ` (${skip.reference})` : ''}`))];
        throw new Error(`The recipient’s Rest action could not be calculated: ${reasons.join('; ')}.`);
      }
      const targetIdempotencyKey = randomUUID();
      const createdAt = new Date().toISOString();
      const targetEvent = {
        id: targetIdempotencyKey,
        type: 'rest.completed' as const,
        characterId: targetCharacterId,
        actorId: playerId,
        buttonId: targetButton.id,
        buttonName: targetButton.name,
        picks: clone(targetOnlyPicks),
        spends: {},
        counterChanges: clone(targetCalculation.counterChanges),
        resourceChanges: clone(targetCalculation.resourceChanges),
        formulaRolls: clone(targetCalculation.formulaRolls),
        skipped: clone(targetCalculation.skipped),
        createdAt,
      };
      const targetPrepared: PreparedRemoteRest = {
        requestId: randomUUID(),
        idempotencyKey: targetIdempotencyKey,
        characterId: targetCharacterId,
        characterName: targetProfile.characterName,
        commitRequest: {
          idempotencyKey: targetIdempotencyKey,
          characterId: targetCharacterId,
          expectedRevision: targetSnapshot.revision,
          nextData: clone(targetCalculation.data),
          event: targetEvent,
        },
        calculation: {
          resourceChanges: clone(targetCalculation.resourceChanges),
          counterChanges: clone(targetCalculation.counterChanges),
          formulaRolls: clone(targetCalculation.formulaRolls),
          skipped: clone(targetCalculation.skipped),
        },
        replayed: false,
      };
      const sourceAfter = await source.repository.readCharacter(request.characterId);
      if (!sourceAfter) throw new Error('The host could not read the prepared source Rest state.');
      const sourcePrepared: PreparedRemoteRest = {
        requestId,
        idempotencyKey: request.idempotencyKey,
        characterId: request.characterId,
        characterName: sourceProfile.characterName,
        commitRequest: {
          idempotencyKey: request.idempotencyKey,
          characterId: request.characterId,
          expectedRevision: request.expectedRevision,
          nextData: clone(sourceAfter.data),
          event: sourceResult.receipt.event,
        },
        calculation: clone(sourceResult.calculation),
        replayed: sourceResult.replayed,
      };
      const transactionId = randomUUID();
      const sourceDelivery: ForOthersParticipantDelivery = {
        transactionId,
        parentIdempotencyKey: request.idempotencyKey,
        participantRole: 'source',
        participantPlayerId: playerId,
        otherCharacterName: targetProfile.characterName,
        prepared: sourcePrepared,
      };
      const targetDelivery: ForOthersParticipantDelivery = {
        transactionId,
        parentIdempotencyKey: request.idempotencyKey,
        participantRole: 'target',
        participantPlayerId: targetEntry.ownerPlayerId,
        otherCharacterName: sourceProfile.characterName,
        prepared: targetPrepared,
      };
      const actionNames = [...new Set(selectedTargetActions.map(({ action }) => action.name))];
      const pending: PendingForOthersRest = {
        transactionId,
        ownerPlayerId: playerId,
        targetPlayerId: targetEntry.ownerPlayerId,
        requestId,
        request: clone(request),
        source: sourceDelivery,
        target: targetDelivery,
        sourceResult: clone(sourceResult),
        sourceAcknowledgement: null,
        targetAcknowledgement: null,
        targetRequired: true,
        targetActionNames: actionNames,
      };
      this.forOthersPending.set(request.idempotencyKey, pending);
      this.activeByProfile.set(sourceKey, request.idempotencyKey);
      this.activeByProfile.set(targetKey, request.idempotencyKey);
      // The target preview is host-owned while the coordinated local writes are pending.
      targetEntry.repository.seed({ ...clone(targetSnapshot), data: clone(targetCalculation.data) });
      return this.toPreparedForOthers(pending);
    } catch (error) {
      // Do not leave the source preview applied if target preparation failed.
      this.resetProfileState(source);
      throw error;
    }
  }

  pendingForOthersDeliveries(playerId: string): ForOthersParticipantDelivery[] {
    const result: ForOthersParticipantDelivery[] = [];
    for (const pending of this.forOthersPending.values()) {
      if (!pending.sourceAcknowledgement && pending.source.participantPlayerId === playerId) result.push(clone(pending.source));
      if (!pending.targetAcknowledgement && pending.target.participantPlayerId === playerId) result.push(clone(pending.target));
    }
    return result;
  }

  /** Returns the original request correlation for a still-pending coordinated transaction. */
  getForOthersPendingRequest(parentIdempotencyKey: string): { requestId: string; ownerPlayerId: string; targetPlayerId: string } | null {
    const pending = this.forOthersPending.get(parentIdempotencyKey);
    return pending ? {
      requestId: pending.requestId,
      ownerPlayerId: pending.ownerPlayerId,
      targetPlayerId: pending.targetPlayerId,
    } : null;
  }

  acknowledgeForOthers(
    playerId: string,
    playerName: string,
    transactionId: string,
    parentIdempotencyKey: string,
    participantRole: 'source' | 'target',
    characterId: string,
    success: boolean,
    updatedProfile?: unknown,
    reason?: string,
  ): CommittedRemoteRest | null {
    const pending = this.forOthersPending.get(parentIdempotencyKey);
    if (!pending || pending.transactionId !== transactionId) throw new Error('The coordinated For Others transaction is no longer pending.');
    const delivery = participantRole === 'source' ? pending.source : pending.target;
    if (!delivery || delivery.participantPlayerId !== playerId || delivery.prepared.characterId !== characterId) {
      throw new Error('This For Others acknowledgement does not belong to the connected player and character.');
    }
    if (!success) {
      if (participantRole === 'source') pending.sourceFailure = (reason || 'The source character could not commit its Rest patch.').slice(0, 240);
      else pending.targetFailure = (reason || 'The recipient character could not commit its Rest patch.').slice(0, 240);
      return null;
    }
    const ownedForAcknowledgement = this.profiles.get(profileKey(playerId, characterId));
    const approvedForAcknowledgement = ownedForAcknowledgement?.profile.version === 2 ? ownedForAcknowledgement.profile : null;
    if (!isRemoteRestProfile(updatedProfile) || updatedProfile.characterId !== characterId
      || updatedProfile.snapshot.revision === delivery.prepared.commitRequest.expectedRevision
      || !approvedForAcknowledgement || updatedProfile.templateId !== approvedForAcknowledgement.templateId
      || updatedProfile.templateFingerprint !== approvedForAcknowledgement.templateFingerprint
      || !sameJson(updatedProfile.snapshot.data, delivery.prepared.commitRequest.nextData)) {
      throw new Error('The player acknowledgement does not match the prepared For Others character patch or a fresh Forge revision.');
    }
    if (participantRole === 'source') {
      pending.sourceAcknowledgement = clone(updatedProfile);
      pending.sourceFailure = undefined;
    } else {
      pending.targetAcknowledgement = clone(updatedProfile);
      pending.targetFailure = undefined;
    }
    if (!pending.sourceAcknowledgement || !pending.targetAcknowledgement) return null;

    const source = this.profiles.get(profileKey(pending.ownerPlayerId, pending.source.prepared.characterId));
    const target = this.profiles.get(profileKey(pending.targetPlayerId, pending.target.prepared.characterId));
    if (!source || !target || !source.stateApproved || !target.stateApproved) {
      throw new Error('A coordinated For Others participant lost its approved host profile before commit completion. The transaction remains locked for GM recovery.');
    }
    this.installAcknowledgedProfile(source, pending.source.prepared, pending.sourceAcknowledgement);
    this.installAcknowledgedProfile(target, pending.target.prepared, pending.targetAcknowledgement);

    const sourceReceipt: RestTransactionReceipt = {
      ...clone(pending.sourceResult.receipt),
      revision: pending.sourceAcknowledgement.snapshot.revision,
    };
    const targetReceipt: RestTransactionReceipt = {
      idempotencyKey: pending.target.prepared.idempotencyKey,
      characterId: pending.target.prepared.characterId,
      revision: pending.targetAcknowledgement.snapshot.revision,
      event: clone(pending.target.prepared.commitRequest.event) as RestTransactionReceipt['event'],
      committedAt: new Date().toISOString(),
    };
    const entry: SharedRestLogEntry = {
      eventId: sourceReceipt.event.id,
      requestId: pending.requestId,
      idempotencyKey: pending.request.idempotencyKey,
      playerId: pending.ownerPlayerId,
      playerName: playerName.slice(0, 40),
      characterId: pending.source.prepared.characterId,
      characterName: pending.source.prepared.characterName,
      buttonId: sourceReceipt.event.buttonId,
      buttonName: sourceReceipt.event.buttonName,
      receipt: sourceReceipt,
      calculation: clone(pending.sourceResult.calculation),
      forOthers: {
        targetPlayerId: pending.targetPlayerId,
        targetCharacterId: pending.target.prepared.characterId,
        targetCharacterName: pending.target.prepared.characterName,
        actionNames: clone(pending.targetActionNames),
        targetReceipt,
        calculation: clone(pending.target.prepared.calculation),
      },
      createdAt: Date.parse(sourceReceipt.event.createdAt),
    };
    const committed: CommittedRemoteRest = {
      entry,
      result: {
        receipt: sourceReceipt,
        calculation: clone(pending.sourceResult.calculation),
        replayed: pending.source.prepared.replayed,
      },
    };
    this.forOthersPending.delete(parentIdempotencyKey);
    this.activeByProfile.delete(profileKey(pending.ownerPlayerId, pending.source.prepared.characterId));
    this.activeByProfile.delete(profileKey(pending.targetPlayerId, pending.target.prepared.characterId));
    this.completed.set(parentIdempotencyKey, {
      ownerPlayerId: pending.ownerPlayerId,
      fingerprint: requestFingerprint(pending.request),
      committed: clone(committed),
    });
    while (this.completed.size > 500) {
      const oldest = this.completed.keys().next().value as string | undefined;
      if (!oldest) break;
      this.completed.delete(oldest);
    }
    this.log.add(entry);
    return clone(committed);
  }

  private installAcknowledgedProfile(owned: OwnedProfile, prepared: PreparedRemoteRest, updated: RemoteRestProfile): void {
    const canonicalProfile = clone(owned.profile) as PersistedRemoteRestProfile;
    canonicalProfile.snapshot.revision = updated.snapshot.revision;
    canonicalProfile.snapshot.data = clone(prepared.commitRequest.nextData);
    // Character names and unmodified numeric references remain host-owned. Only Resource
    // Fields changed by this approved patch may advance their canonical numeric value.
    if (canonicalProfile.version === 2) {
      for (const change of prepared.calculation.resourceChanges) {
        const field = canonicalProfile.snapshot.template.fields.find((item) => item.key === change.field);
        if ((field?.type === 'number' || field?.type === 'rating') && Object.prototype.hasOwnProperty.call(canonicalProfile.numericFields, change.field)) {
          const tracked = isRecord(canonicalProfile.snapshot.data.__forgeResourceValues)
            ? canonicalProfile.snapshot.data.__forgeResourceValues[change.field] : undefined;
          const raw = tracked ?? canonicalProfile.snapshot.data[change.field];
          if (typeof raw === 'number' && Number.isFinite(raw) && Math.abs(raw) <= 1_000_000_000) canonicalProfile.numericFields[change.field] = raw;
        }
      }
    }
    const refreshed = this.createOwnedProfile(owned.ownerPlayerId, canonicalProfile, canonicalProfile.snapshot.data, true);
    owned.profile = refreshed.profile;
    owned.repository = refreshed.repository;
    owned.coordinator = refreshed.coordinator;
    owned.stateApproved = true;
  }

  acknowledge(
    playerId: string,
    playerName: string,
    characterId: string,
    idempotencyKey: string,
    success: boolean,
    updatedProfile?: unknown,
    failureReason?: string,
  ): CommittedRemoteRest {
    const completed = this.completed.get(idempotencyKey);
    if (completed) {
      if (completed.ownerPlayerId !== playerId || completed.committed.entry.characterId !== characterId) {
        throw new Error('This completed Rest transaction belongs to another player or character.');
      }
      if (!success) throw new Error('This Rest transaction was already committed and cannot be rolled back by a repeated acknowledgement.');
      return clone(completed.committed);
    }
    const pending = this.pending.get(idempotencyKey);
    if (!pending || pending.ownerPlayerId !== playerId || pending.request.characterId !== characterId) {
      throw new Error('No matching Rest transaction is awaiting this player and character confirmation.');
    }
    const profile = this.profiles.get(profileKey(playerId, pending.request.characterId));
    const key = profileKey(playerId, pending.request.characterId);
    if (!success) {
      // Keep the already-prepared operation and profile lock. The client may reconnect
      // after fixing a local Vault/Forge issue and replay this exact patch. Never reroll.
      pending.lastFailure = (failureReason?.trim() || 'The player could not persist the Rest changes in its local Statblock Forge.')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .slice(0, 240);
      throw new Error(`${pending.lastFailure} The prepared Rest remains pending; no shared Rest event was published.`);
    }
    if (!isRemoteRestProfile(updatedProfile)
      || updatedProfile.characterId !== pending.request.characterId
      || updatedProfile.snapshot.revision === pending.request.expectedRevision
      || (profile?.profile.version === 2 && (updatedProfile.templateId !== profile.profile.templateId
        || updatedProfile.templateFingerprint !== profile.profile.templateFingerprint))
      || !sameJson(updatedProfile.snapshot.data, pending.prepared.commitRequest.nextData)) {
      throw new Error('The player acknowledgement does not match the host-prepared Rest state or a fresh Forge revision.');
    }
    this.pending.delete(idempotencyKey);
    this.activeByProfile.delete(key);
    if (profile) {
      // The host retains its own calculated state. The player's file is only a local mirror.
      // Advance the revision after confirming that the local commit exactly matches the patch.
      const canonicalProfile = clone(profile.profile) as PersistedRemoteRestProfile;
      canonicalProfile.snapshot.revision = updatedProfile.snapshot.revision;
      canonicalProfile.snapshot.data = clone(pending.prepared.commitRequest.nextData);
      canonicalProfile.characterName = updatedProfile.characterName;
      if (canonicalProfile.version === 2) {
        for (const change of pending.result.receipt.event.resourceChanges) {
          const field = canonicalProfile.snapshot.template.fields.find((item) => item.key === change.field);
          if ((field?.type === 'number' || field?.type === 'rating') && Object.prototype.hasOwnProperty.call(canonicalProfile.numericFields, change.field)) {
            const tracked = isRecord(canonicalProfile.snapshot.data.__forgeResourceValues)
              ? canonicalProfile.snapshot.data.__forgeResourceValues[change.field] : undefined;
            const raw = tracked ?? canonicalProfile.snapshot.data[change.field];
            if (typeof raw === 'number' && Number.isFinite(raw) && Math.abs(raw) <= 1_000_000_000) canonicalProfile.numericFields[change.field] = raw;
          }
        }
      }
      // If this transaction was recovered from a legacy trust-based snapshot, the completed
      // transaction does not retroactively attest its starting values. Keep it locked for GM review.
      const remainedApproved = profile.stateApproved;
      const refreshed = this.createOwnedProfile(playerId, canonicalProfile, canonicalProfile.snapshot.data, remainedApproved);
      profile.profile = refreshed.profile;
      profile.repository = refreshed.repository;
      profile.coordinator = refreshed.coordinator;
      profile.stateApproved = remainedApproved;
    }
    // The player Forge owns the durable commit revision. Reflect that revision in the shared
    // receipt instead of exposing the temporary host preview repository's revision counter.
    const receipt: RestTransactionReceipt = {
      ...pending.result.receipt,
      revision: updatedProfile.snapshot.revision,
    };
    const entry: SharedRestLogEntry = {
      eventId: receipt.event.id,
      requestId: pending.requestId,
      idempotencyKey,
      playerId,
      playerName: playerName.slice(0, 40),
      characterId: pending.request.characterId,
      characterName: pending.prepared.characterName,
      buttonId: receipt.event.buttonId,
      buttonName: receipt.event.buttonName,
      receipt,
      calculation: pending.result.calculation,
      createdAt: Date.parse(receipt.event.createdAt),
    };
    const committed: CommittedRemoteRest = {
      entry,
      result: { ...pending.result, receipt, replayed: pending.prepared.replayed },
    };
    this.completed.set(idempotencyKey, { ownerPlayerId: playerId, fingerprint: requestFingerprint(pending.request), committed: clone(committed) });
    while (this.completed.size > 500) {
      const oldest = this.completed.keys().next().value as string | undefined;
      if (!oldest) break;
      this.completed.delete(oldest);
    }
    this.log.add(entry);
    return clone(committed);
  }

  setPlayerName(playerId: string, displayName: string): void {
    for (const [idempotencyKey, value] of this.completed) {
      if (value.ownerPlayerId !== playerId || value.committed.entry.playerName === displayName) continue;
      value.committed.entry.playerName = displayName;
      this.completed.set(idempotencyKey, value);
    }
  }

  pendingForPlayer(playerId: string): PreparedRemoteRest[] {
    return [...this.pending.values()].filter((item) => item.ownerPlayerId === playerId).map((item) => clone(item.prepared));
  }

  /** Summarizes unresolved prepared operations without exposing patches or character data. */
  listPendingOperations(): PendingRestOperationSummary[] {
    const result: PendingRestOperationSummary[] = [];
    for (const pending of this.pending.values()) {
      result.push({
        kind: 'rest',
        requestId: pending.requestId,
        idempotencyKey: pending.prepared.idempotencyKey,
        transactionId: null,
        createdAt: Date.parse(pending.prepared.commitRequest.event.createdAt) || 0,
        sourcePlayerId: pending.ownerPlayerId,
        sourceCharacterId: pending.prepared.characterId,
        sourceCharacterName: pending.prepared.characterName,
        sourceAcknowledged: false,
        sourceFailure: pending.lastFailure ?? null,
        targetPlayerId: null,
        targetCharacterId: null,
        targetCharacterName: null,
        targetAcknowledged: null,
        targetFailure: null,
      });
    }
    for (const pending of this.forOthersPending.values()) {
      result.push({
        kind: 'for-others',
        requestId: pending.requestId,
        idempotencyKey: pending.request.idempotencyKey,
        transactionId: pending.transactionId,
        createdAt: Date.parse(pending.source.prepared.commitRequest.event.createdAt) || 0,
        sourcePlayerId: pending.ownerPlayerId,
        sourceCharacterId: pending.source.prepared.characterId,
        sourceCharacterName: pending.source.prepared.characterName,
        sourceAcknowledged: pending.sourceAcknowledgement !== null,
        sourceFailure: pending.sourceFailure ?? null,
        targetPlayerId: pending.targetPlayerId,
        targetCharacterId: pending.target.prepared.characterId,
        targetCharacterName: pending.target.prepared.characterName,
        targetAcknowledged: pending.targetAcknowledgement !== null,
        targetFailure: pending.targetFailure ?? null,
      });
    }
    return result.sort((left, right) => left.createdAt - right.createdAt).map((item) => clone(item));
  }

  getLog(): SharedRestLogEntry[] { return this.log.list(); }

  exportState(): PersistedRestSessionAuthorityV4 {
    return {
      version: 4,
      profiles: [...this.profiles.values()].map((owned) => ({ playerId: owned.ownerPlayerId, profile: clone(owned.profile), stateApproved: owned.stateApproved })),
      stateProposals: [...this.stateProposals.values()].map((proposal) => clone(proposal)),
      forOthersGrants: this.listForOthersGrants(),
      pending: [...this.pending.values()].map((item) => clone(item)),
      completed: [...this.completed.entries()].map(([idempotencyKey, value]) => ({ idempotencyKey, ...clone(value) })),
      forOthersPending: [...this.forOthersPending.values()].map((item) => clone(item)),
      log: this.log.list(),
    };
  }

  restoreState(value: unknown): void {
    if (!isRecord(value) || (value.version !== 1 && value.version !== 2 && value.version !== 3 && value.version !== 4) || !Array.isArray(value.profiles)
      || (value.version >= 2 && !Array.isArray(value.stateProposals))
      || (value.version >= 3 && !Array.isArray(value.forOthersGrants))
      || (value.version === 4 && !Array.isArray(value.forOthersPending))
      || !Array.isArray(value.pending) || !Array.isArray(value.completed) || !Array.isArray(value.log)
      || value.profiles.length > 256 || (Array.isArray(value.stateProposals) && value.stateProposals.length > 256) || value.pending.length > 64
      || value.completed.length > 500 || (Array.isArray(value.forOthersPending) && value.forOthersPending.length > 64) || value.log.length > 500) {
      throw new Error('Persisted Rest authority data is invalid or uses an unsupported schema. It was not discarded.');
    }

    const profiles = new Map<string, OwnedProfile>();
    for (const item of value.profiles) {
      if (!isRecord(item) || !validText(item.playerId, 128) || !isPersistedRemoteRestProfile(item.profile)) {
        throw new Error('Persisted Rest profile data is invalid. Host recovery was stopped to avoid losing pending operations.');
      }
      const persistedProfile = item.profile;
      const key = profileKey(item.playerId, persistedProfile.characterId);
      const characterAlias = persistedProfile.characterId;
      const aliasCollision = [...profiles.entries()].some(([profileEntryKey, owned]) => profileEntryKey !== key
        && owned.profile.characterId === characterAlias);
      if (profiles.has(key)) throw new Error('Persisted Rest profiles contain a duplicate player/character pair.');
      if (aliasCollision) throw new Error('Persisted Rest profiles contain a duplicate opaque character alias across players.');
      const stateApproved = value.version >= 2 && item.stateApproved === true;
      profiles.set(key, this.createOwnedProfile(item.playerId, persistedProfile, undefined, stateApproved));
    }

    const stateProposals = new Map<string, RestStateApprovalProposal>();
    if (value.version >= 2) {
      for (const proposal of value.stateProposals as unknown[]) {
        if (!isRestStateApprovalProposal(proposal)) throw new Error('Persisted Rest state approval proposal is invalid.');
        const key = profileKey(proposal.ownerPlayerId, proposal.profile.characterId);
        const aliasCollision = [...profiles.entries()].some(([profileEntryKey, owned]) => profileEntryKey !== key && owned.profile.characterId === proposal.profile.characterId)
          || [...stateProposals.entries()].some(([proposalEntryKey, existing]) => proposalEntryKey !== key && existing.profile.characterId === proposal.profile.characterId);
        if (stateProposals.has(key) || aliasCollision) throw new Error('Persisted Rest state proposals contain a duplicate character alias.');
        stateProposals.set(key, clone(proposal));
      }
    }

    const grants = new Map<string, ForOthersGrant>();
    if (value.version >= 3) {
      for (const rawGrant of value.forOthersGrants as unknown[]) {
        if (!isForOthersGrant(rawGrant)) throw new Error('Persisted For Others grant is invalid.');
        const source = profiles.get(profileKey(rawGrant.sourcePlayerId, rawGrant.sourceCharacterId));
        const target = profiles.get(profileKey(rawGrant.targetPlayerId, rawGrant.targetCharacterId));
        const sourceButtons = source?.profile.version === 2 ? readRestButtons(source.profile.snapshot.template.recovery) : { buttons: [], issues: [{ path: 'recovery', code: 'missing-source', message: 'missing' }] };
        const sourceAllowsForOthers = sourceButtons.issues.length === 0
          && sourceButtons.buttons.some((button) => button.choices?.some((choice) => choice.actions.some((action) => action.forOthers === true)));
        if (!source?.stateApproved || source.profile.version !== 2 || !target?.stateApproved || target.profile.version !== 2 || source.ownerPlayerId === target.ownerPlayerId
          || rawGrant.sourceCharacterId === rawGrant.targetCharacterId || !sourceAllowsForOthers
          || source.profile.templateId !== rawGrant.templateId || target.profile.templateId !== rawGrant.templateId
          || source.profile.templateFingerprint !== rawGrant.templateFingerprint || target.profile.templateFingerprint !== rawGrant.templateFingerprint) {
          throw new Error('Persisted For Others grant no longer matches its approved character profiles or source Template action.');
        }
        const key = forOthersGrantKey(rawGrant.sourcePlayerId, rawGrant.sourceCharacterId, rawGrant.targetPlayerId, rawGrant.targetCharacterId);
        if (grants.has(key)) throw new Error('Persisted For Others grants contain a duplicate permission.');
        grants.set(key, clone(rawGrant));
      }
    }

    const pending = new Map<string, PendingRest>();
    const activeByProfile = new Map<string, string>();
    for (const item of value.pending) {
      if (!isRecord(item) || !validText(item.ownerPlayerId, 128) || !validText(item.requestId, 100)
        || !isRemoteRestRequest(item.request) || !isPreparedRemoteRest(item.prepared)
        || !isRecord(item.result) || !isRestTransactionReceipt(item.result.receipt)
        || !isCalculation(item.result.calculation) || typeof item.result.replayed !== 'boolean'
        || (item.lastFailure !== undefined && (typeof item.lastFailure !== 'string' || item.lastFailure.length > 240))) {
        throw new Error('Persisted pending Rest data is invalid. Host recovery was stopped to avoid rerolling a prepared Rest.');
      }
      const request = item.request;
      const prepared = item.prepared;
      if (prepared.idempotencyKey !== request.idempotencyKey || prepared.requestId !== item.requestId
        || prepared.characterId !== request.characterId || prepared.commitRequest.expectedRevision !== request.expectedRevision
        || item.result.receipt.idempotencyKey !== request.idempotencyKey) {
        throw new Error('Persisted pending Rest data failed its consistency checks.');
      }
      const key = profileKey(item.ownerPlayerId, request.characterId);
      const owned = profiles.get(key);
      if (!owned || activeByProfile.has(key)) throw new Error('Persisted pending Rest data has no unique matching player profile.');
      // The preview repository already contains the prepared changes. Restore that exact state
      // so a failed local commit can be reset and a retry never rolls the dice again.
      owned.repository.seed({ ...clone(owned.profile.snapshot), data: clone(prepared.commitRequest.nextData) });
      pending.set(request.idempotencyKey, {
        ownerPlayerId: item.ownerPlayerId,
        requestId: item.requestId,
        request: clone(request),
        prepared: clone(prepared),
        result: clone(item.result) as CommittedRemoteRest['result'],
        ...(typeof item.lastFailure === 'string' ? { lastFailure: item.lastFailure } : {}),
      });
      activeByProfile.set(key, request.idempotencyKey);
    }

    const forOthersPending = new Map<string, PendingForOthersRest>();
    if (value.version === 4) {
      for (const raw of value.forOthersPending as unknown[]) {
        if (!isPendingForOthersRest(raw)) {
          throw new Error('Persisted coordinated For Others transaction is invalid. Host recovery was stopped to avoid applying only one character patch.');
        }
        const item = clone(raw);
        const sourceKey = profileKey(item.ownerPlayerId, item.source.prepared.characterId);
        const targetKey = profileKey(item.targetPlayerId, item.target.prepared.characterId);
        const source = profiles.get(sourceKey);
        const target = profiles.get(targetKey);
        const sourceProfile = source?.profile.version === 2 ? source.profile : null;
        const targetProfile = target?.profile.version === 2 ? target.profile : null;
        if (!source?.stateApproved || !target?.stateApproved || !sourceProfile || !targetProfile || sourceKey === targetKey
          || item.source.prepared.commitRequest.expectedRevision !== item.request.expectedRevision
          || item.target.prepared.commitRequest.expectedRevision !== targetProfile.snapshot.revision
          || sourceProfile.templateId !== targetProfile.templateId
          || sourceProfile.templateFingerprint !== targetProfile.templateFingerprint
          || activeByProfile.has(sourceKey) || activeByProfile.has(targetKey)
          || pending.has(item.request.idempotencyKey) || forOthersPending.has(item.request.idempotencyKey)) {
          throw new Error('Persisted coordinated For Others transaction no longer matches two unique approved profiles. Recovery was stopped to prevent a split character state.');
        }
        source.repository.seed({ ...clone(sourceProfile.snapshot), data: clone(item.source.prepared.commitRequest.nextData) });
        target.repository.seed({ ...clone(targetProfile.snapshot), data: clone(item.target.prepared.commitRequest.nextData) });
        forOthersPending.set(item.request.idempotencyKey, item);
        activeByProfile.set(sourceKey, item.request.idempotencyKey);
        activeByProfile.set(targetKey, item.request.idempotencyKey);
      }
    }

    const completed = new Map<string, { ownerPlayerId: string; fingerprint: string; committed: CommittedRemoteRest }>();
    for (const item of value.completed) {
      if (!isRecord(item) || !validText(item.idempotencyKey, 128) || !validText(item.ownerPlayerId, 128)
        || typeof item.fingerprint !== 'string' || item.fingerprint.length > 20_000 || !isCommittedRemoteRest(item.committed)
        || item.committed.entry.idempotencyKey !== item.idempotencyKey) {
        throw new Error('Persisted completed Rest data is invalid.');
      }
      if (completed.has(item.idempotencyKey)) throw new Error('Persisted completed Rest data contains duplicate transaction IDs.');
      completed.set(item.idempotencyKey, {
        ownerPlayerId: item.ownerPlayerId,
        fingerprint: item.fingerprint,
        committed: clone(item.committed),
      });
    }

    const logEntries: SharedRestLogEntry[] = [];
    for (const entry of value.log) {
      if (!isSharedRestLogEntry(entry)) throw new Error('Persisted Rest Log contains an invalid entry.');
      logEntries.push(clone(entry));
    }

    this.profiles.clear();
    this.stateProposals.clear();
    this.pending.clear();
    this.forOthersPending.clear();
    this.completed.clear();
    this.activeByProfile.clear();
    this.forOthersGrants.clear();
    this.log.clear();
    for (const [key, owned] of profiles) this.profiles.set(key, owned);
    for (const [key, proposal] of stateProposals) this.stateProposals.set(key, proposal);
    for (const [key, operation] of pending) this.pending.set(key, operation);
    for (const [key, operation] of forOthersPending) this.forOthersPending.set(key, operation);
    for (const [key, operation] of completed) this.completed.set(key, operation);
    for (const [key, idempotencyKey] of activeByProfile) this.activeByProfile.set(key, idempotencyKey);
    for (const [key, grant] of grants) this.forOthersGrants.set(key, grant);
    for (const entry of logEntries) this.log.add(entry);
  }

  removePlayer(playerId: string): void {
    if ([...this.forOthersPending.values()].some((item) => item.ownerPlayerId === playerId || item.targetPlayerId === playerId)) {
      throw new Error('This player participates in a coordinated For Others Rest that is not fully committed. Resolve the pending two-character transaction before removing the player.');
    }
    for (const [key, proposal] of this.stateProposals) if (proposal.ownerPlayerId === playerId) this.stateProposals.delete(key);
    for (const [key, owned] of this.profiles) {
      if (owned.ownerPlayerId === playerId) this.profiles.delete(key);
    }
    for (const [idempotencyKey, item] of this.pending) {
      if (item.ownerPlayerId !== playerId) continue;
      this.pending.delete(idempotencyKey);
      this.activeByProfile.delete(profileKey(playerId, item.request.characterId));
    }
    for (const [key, grant] of this.forOthersGrants) {
      if (grant.sourcePlayerId === playerId || grant.targetPlayerId === playerId) this.forOthersGrants.delete(key);
    }
  }

  clearActiveState(): void {
    this.profiles.clear();
    this.stateProposals.clear();
    this.pending.clear();
    this.forOthersPending.clear();
    this.completed.clear();
    this.activeByProfile.clear();
    this.forOthersGrants.clear();
  }

  clear(): void {
    this.profiles.clear();
    this.stateProposals.clear();
    this.pending.clear();
    this.forOthersPending.clear();
    this.completed.clear();
    this.activeByProfile.clear();
    this.forOthersGrants.clear();
    this.log.clear();
  }

  private resetProfileState(owned: OwnedProfile): void {
    const repository = new InMemoryRestStateRepository();
    repository.seed(clone(owned.profile.snapshot));
    owned.repository = repository;
    owned.coordinator = new RestTransactionCoordinator(repository, {
      authorize: async (actorId, characterId) => actorId === owned.ownerPlayerId && characterId === owned.profile.characterId,
      resolveNumericField: (fieldKey) => {
        const value = owned.profile.numericFields[fieldKey];
        return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000_000 ? value : null;
      },
      roll: (formula) => {
        const parsed = parseForgeRawFormula(formula);
        if (!parsed.ok) return null;
        try { return rollParsedFormula(parsed).total; } catch { return null; }
      },
    });
  }
}
