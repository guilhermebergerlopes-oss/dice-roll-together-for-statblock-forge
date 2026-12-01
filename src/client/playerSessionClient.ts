import { PROTOCOL_VERSION, type ProtocolEnvelope } from '../server/protocol/messages.ts';
import { buildManualDicePoolFormula, normalizeManualDicePool, normalizeManualDicePoolOptions, type ManualDicePool, type ManualDicePoolOptions } from '../core/formula/dicePool.ts';
import { isRollVisibility, isSharedRollLogEntry, type RollVisibility, type SharedRollLogEntry } from '../roll-log/model.ts';
import { isSharedRestLogEntry, type SharedRestLogEntry } from '../roll-log/restModel.ts';
import type { RemoteRestProfile } from '../rest/remoteProfile.ts';
import type { RestCommitRequest, RestCharacterSnapshot } from '../rest/transaction.ts';
import type { CommittedRemoteRest, PreparedRemoteRest, RemoteRestRequest, ForOthersParticipantDelivery } from '../server/rest/restSessionAuthority.ts';
import { isPublicApprovedCharacterProfile, type CharacterVerificationProposalInput, type PublicApprovedCharacterProfile } from '../server/verification/verifiedCharacterProfiles.ts';
import { isOpaqueCharacterId } from '../security/opaqueCharacterId.ts';
import { isForgeTemplateDiceSet, type ForgeTemplateDiceSetContract } from '../integration/statblock-forge/templateContracts.ts';
import type { CharacterVerificationChallenge } from '../security/characterVerificationChallenge.ts';
import type { ForgeSessionTemplateDescriptor, ForgeSessionTemplatePackageV1 } from '../integration/statblock-forge/contracts.ts';

export type PlayerConnectionState = 'disconnected' | 'connecting' | 'pending' | 'connected' | 'rejected';

export interface PlayerSessionSnapshot {
  state: PlayerConnectionState;
  hostUrl: string | null;
  certificateFingerprint: string | null;
  requestId: string | null;
  playerId: string | null;
  role: 'gm' | 'player' | 'observer' | null;
  resumeToken: string | null;
  reason: string | null;
  notice: string | null;
  campaignRosterMember: boolean;
  campaignRequiresCharacterApproval: boolean;
  availableTemplates: ForgeSessionTemplateDescriptor[];
}

export type PlayerClientEvent =
  | { type: 'state'; snapshot: PlayerSessionSnapshot }
  | { type: 'message'; messageType: string; payload: Record<string, unknown> }
  | { type: 'error'; message: string };

export interface RestForOthersTarget { characterId: string; characterName: string; playerName: string; }

interface PendingForOthersTargets { resolve: (targets: RestForOthersTarget[]) => void; reject: (error: Error) => void; timeout: ReturnType<typeof setTimeout>; }

interface PendingSessionTemplatePackage {
  templateId: string;
  resolve: (pkg: ForgeSessionTemplatePackageV1) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  header: { templateName: string; fileName: string; templateFingerprint: string; sha256: string; sizeBytes: number; chunkCount: number } | null;
  chunks: Map<number, string>;
}

export interface PlayerDicePoolRollRequest {
  characterId: string;
  characterName?: string;
  label: string;
  dicePool: ManualDicePool;
  modifier?: number;
  options?: ManualDicePoolOptions;
  templateId?: string;
  templateFingerprint?: string;
  visibility: RollVisibility;
}

export class PlayerRequestRejectedError extends Error {
  readonly code: string | null;

  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = 'PlayerRequestRejectedError';
    this.code = code;
  }
}

export interface PlayerRestApplyOutcome {
  updatedProfile: RemoteRestProfile;
  updatedSnapshot: RestCharacterSnapshot | null;
}

export type PlayerRestCommitHandler = (
  request: RestCommitRequest,
  characterName: string,
) => Promise<PlayerRestApplyOutcome>;

interface PendingCampaignReturn {
  resolve: (result: { campaignId: string; campaignName: string; playerName: string }) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface PendingCharacterChallenge {
  resolve: (challenge: CharacterVerificationChallenge) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface PendingCharacterProfileProposal {
  characterId: string;
  resolve: (result: { proposalId: string; characterId: string; characterName: string; fieldCount: number }) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface PendingTemplateDiceSet {
  templateId: string;
  expectedFingerprint?: string;
  resolve: (diceSet: ForgeTemplateDiceSetContract) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface PendingProfileSync {
  characterId: string;
  resolve: () => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface PendingDiceFieldRoll {
  resolve: (entry: SharedRollLogEntry | null) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface PendingDicePoolRoll {
  resolve: (entry: SharedRollLogEntry | null) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

export interface VerifiedDiceFieldRollRequest {
  characterId: string; characterName: string; fieldKey: string; sourceRevision: string;
  templateId: string; templateFingerprint?: string; referenceValues: Record<string, number>; visibility: RollVisibility;
  /** Present for ordinary roll links and for composed Add to Next Roll actions. */
  linkFormula?: string;
  /** Human-readable label for generic statblock links without a unique Field wrapper. */
  linkLabel?: string;
  /** Ask the GM host to prepend the selected Template's default dice before this queued modifier formula. */
  prependTemplateDefaultDice?: boolean;
  /** UI-selected advantage/disadvantage, applied by the GM to the trusted formula. */
  requestedAdvantage?: 'advantage' | 'disadvantage';
}

interface PendingRestRequest {
  requestId: string;
  resolve: (value: { committed: CommittedRemoteRest; updatedSnapshot: RestCharacterSnapshot | null }) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  updatedSnapshot: RestCharacterSnapshot | null;
}

export interface PlayerConnectOptions {
  hostUrl: string;
  sessionCode: string;
  displayName: string;
  certificateFingerprint?: string;
  /** Internal transport override used by the opaque relay tunnel. */
  transport?: WebSocket;
  /** GM-issued campaign credential; validates and auto-admits the rostered player during the join handshake. */
  campaignReturnCode?: string;
}

function normalizeSessionTemplateDescriptors(value: unknown): ForgeSessionTemplateDescriptor[] {
  if (!Array.isArray(value)) return [];
  const byId = new Map<string, ForgeSessionTemplateDescriptor>();
  for (const item of value) {
    if (!isRecord(item) || typeof item.templateId !== 'string' || !item.templateId.trim() || item.templateId.length > 128
      || typeof item.templateName !== 'string' || !item.templateName.trim() || item.templateName.length > 120
      || typeof item.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(item.fingerprint)) continue;
    byId.set(item.templateId, { templateId: item.templateId, templateName: item.templateName, fingerprint: item.fingerprint });
  }
  return [...byId.values()].sort((a, b) => a.templateName.localeCompare(b.templateName));
}


function normalizePinnedFingerprint(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/^sha256:/, '').replace(/:/g, '');
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw new Error('Enter the full SHA-256 certificate fingerprint supplied by the GM.');
  return `sha256:${normalized}`;
}

function isNodeDesktopRuntime(): boolean {
  return typeof process !== 'undefined' && typeof process.versions?.node === 'string';
}

async function createPinnedTlsSocket(url: string, fingerprint: string): Promise<WebSocket> {
  if (!isNodeDesktopRuntime()) {
    throw new Error('Direct LAN/TLS connections are available only on Obsidian Desktop. Join this session using the Supabase online invitation on Mobile.');
  }
  const { PinnedTlsWebSocketClient } = await import('./pinnedTlsWebSocket.ts');
  return new PinnedTlsWebSocketClient(url, fingerprint) as unknown as WebSocket;
}

function normalizeWebSocketUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300) throw new Error('Enter a valid server address.');
  let url: URL;
  try { url = new URL(trimmed); } catch { throw new Error('The server address is not a valid URL.'); }
  if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new Error('Use a ws:// or http:// server address.');
  if (url.username || url.password || url.search || url.hash) throw new Error('The server address cannot contain credentials, query parameters or a fragment.');
  url.pathname = '/ws';
  return url.toString();
}


function assertTransportPolicy(value: string): void {
  const url = new URL(value);
  if (url.protocol === 'ws:') {
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
      throw new Error('Unencrypted ws:// is permitted only for local loopback testing. Use wss:// and verify the GM certificate fingerprint for LAN or remote sessions.');
    }
  }
}

function makeEnvelope<T>(type: string, payload: T, messageId = globalThis.crypto.randomUUID()): ProtocolEnvelope<string, T> {
  return {
    protocol: PROTOCOL_VERSION,
    type,
    messageId,
    sentAt: Date.now(),
    payload,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export class PlayerSessionClient {
  private socket: WebSocket | null = null;
  private readonly onEvent: (event: PlayerClientEvent) => void;
  private readonly rollLog: SharedRollLogEntry[] = [];
  private readonly receivedEventIds = new Set<string>();
  private readonly restLog: SharedRestLogEntry[] = [];
  private readonly receivedRestEventIds = new Set<string>();
  private readonly verifiedProfiles = new Map<string, PublicApprovedCharacterProfile>();
  private readonly approvedRestCharacterIds = new Set<string>();
  private readonly pendingProfileSyncs = new Map<string, PendingProfileSync>();
  private readonly pendingDiceFieldRolls = new Map<string, PendingDiceFieldRoll>();
  private readonly pendingDicePoolRolls = new Map<string, PendingDicePoolRoll>();
  private readonly pendingCharacterChallenges = new Map<string, PendingCharacterChallenge>();
  private readonly pendingCharacterProposals = new Map<string, PendingCharacterProfileProposal>();
  private readonly pendingTemplateDiceSets = new Map<string, PendingTemplateDiceSet>();
  private readonly pendingSessionTemplatePackages = new Map<string, PendingSessionTemplatePackage>();
  private readonly pendingCampaignReturns = new Map<string, PendingCampaignReturn>();
  private readonly pendingRestRequests = new Map<string, PendingRestRequest>();
  private readonly applyingPreparedRest = new Set<string>();
  private readonly pendingForOthersTargets = new Map<string, PendingForOthersTargets>();
  private restCommitHandler: PlayerRestCommitHandler | null = null;
  private snapshot: PlayerSessionSnapshot = {
    state: 'disconnected', hostUrl: null, certificateFingerprint: null, requestId: null, playerId: null,
    role: null, resumeToken: null, reason: null, notice: null, campaignRosterMember: false, campaignRequiresCharacterApproval: false, availableTemplates: [],
  };

  constructor(onEvent: (event: PlayerClientEvent) => void = () => undefined) {
    this.onEvent = onEvent;
  }

  getSnapshot(): PlayerSessionSnapshot {
    return { ...this.snapshot };
  }

  getRollLog(): SharedRollLogEntry[] {
    return this.rollLog.map((entry) => structuredClone(entry));
  }

  getRestLog(): SharedRestLogEntry[] {
    return this.restLog.map((entry) => structuredClone(entry));
  }

  getVerifiedCharacterProfiles(): PublicApprovedCharacterProfile[] {
    return [...this.verifiedProfiles.values()].map((profile) => structuredClone(profile));
  }

  getApprovedRestCharacterIds(): string[] {
    return [...this.approvedRestCharacterIds].sort();
  }

  requestCharacterVerificationChallenge(): Promise<CharacterVerificationChallenge> {
    this.requireConnectedPlayer('request a character-verification challenge');
    const messageId = globalThis.crypto.randomUUID();
    const promise = new Promise<CharacterVerificationChallenge>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingCharacterChallenges.delete(messageId);
        reject(new Error('The GM host did not issue a character-verification challenge.'));
      }, 10_000);
      this.pendingCharacterChallenges.set(messageId, { resolve, reject, timeout });
    });
    try {
      this.socket!.send(JSON.stringify(makeEnvelope('character.profile.challenge.request', {}, messageId)));
    } catch (error) {
      const pending = this.pendingCharacterChallenges.get(messageId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCharacterChallenges.delete(messageId);
        pending.reject(error instanceof Error ? error : new Error('Could not request a verification challenge.'));
      }
    }
    return promise;
  }

  /** Redeems a GM-issued campaign return code after the player has joined the current session. */
  requestCampaignReturnCode(codeValue: string): Promise<{ campaignId: string; campaignName: string; playerName: string }> {
    this.requireConnectedPlayer('rejoin a campaign');
    const code = codeValue.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(code)) {
      throw new Error('Enter the 12-character campaign return code supplied by the GM.');
    }
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise<{ campaignId: string; campaignName: string; playerName: string }>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingCampaignReturns.delete(requestId);
        reject(new Error('The GM did not confirm the campaign return code.'));
      }, 15_000);
      this.pendingCampaignReturns.set(requestId, { resolve, reject, timeout });
    });
    try {
      this.socket!.send(JSON.stringify(makeEnvelope('campaign.return.request', { code }, requestId)));
    } catch (error) {
      const pending = this.pendingCampaignReturns.get(requestId);
      if (pending) { clearTimeout(pending.timeout); this.pendingCampaignReturns.delete(requestId); pending.reject(error instanceof Error ? error : new Error('Could not send the campaign return code.')); }
    }
    return promise;
  }

  /** Fetches the Set Dice profile from the GM's session-approved Template.
   * The player does not need the custom Set Dice JSON in their own Vault.
   */
  requestTemplateDiceSet(templateId: string, expectedFingerprint?: string): Promise<ForgeTemplateDiceSetContract> {
    this.requireConnectedPlayer('load the GM-approved Set Dice');
    const id = templateId.trim();
    if (!id || id.length > 128 || /[\\/\u0000-\u001f]/.test(id)
      || (expectedFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(expectedFingerprint))) {
      throw new Error('The selected character Template identity is invalid.');
    }
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise<ForgeTemplateDiceSetContract>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingTemplateDiceSets.delete(requestId);
        reject(new Error('The GM did not return the Set Dice profile for this Template.'));
      }, 10_000);
      this.pendingTemplateDiceSets.set(requestId, { templateId: id, ...(expectedFingerprint ? { expectedFingerprint } : {}), resolve, reject, timeout });
    });
    try {
      this.socket!.send(JSON.stringify(makeEnvelope('template.dice-set.request', { templateId: id }, requestId)));
    } catch (error) {
      const pending = this.pendingTemplateDiceSets.get(requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingTemplateDiceSets.delete(requestId);
        pending.reject(error instanceof Error ? error : new Error('Could not request the GM Set Dice profile.'));
      }
    }
    return promise;
  }

  /** Downloads a Template explicitly made available by the GM for this session. */
  requestSessionTemplatePackage(templateId: string, timeoutMs = 120_000): Promise<ForgeSessionTemplatePackageV1> {
    this.requireConnectedPlayer('download a session Template');
    const id = templateId.trim();
    const descriptor = this.snapshot.availableTemplates.find((item) => item.templateId === id);
    if (!descriptor || !/^[a-f0-9]{64}$/.test(descriptor.fingerprint)) {
      throw new Error('This Template is not available in the current GM-approved session catalog.');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 10_000 || timeoutMs > 300_000) throw new Error('Invalid session Template download timeout.');
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise<ForgeSessionTemplatePackageV1>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingSessionTemplatePackages.delete(requestId);
        reject(new Error('The GM did not finish sending the Template package. Check the connection and try again.'));
      }, timeoutMs);
      this.pendingSessionTemplatePackages.set(requestId, { templateId: id, resolve, reject, timeout, header: null, chunks: new Map() });
    });
    try {
      this.socket!.send(JSON.stringify(makeEnvelope('template.package.request', { templateId: id }, requestId)));
    } catch (error) {
      const pending = this.pendingSessionTemplatePackages.get(requestId);
      if (pending) this.rejectPendingSessionTemplatePackage(requestId, error instanceof Error ? error : new Error('Could not request the session Template.'));
    }
    return promise;
  }

  proposeCharacterProfile(profile: CharacterVerificationProposalInput): string {
    this.requireConnectedPlayer('submit a character for GM verification');
    if (profile.version !== 3 || !profile.sourceProof) throw new Error('A fresh GM-issued character-verification challenge is required.');
    const message = makeEnvelope('character.profile.propose', { profile });
    this.socket!.send(JSON.stringify(message));
    return message.messageId;
  }

  /** Resolves only after the GM host confirms that the proposal was persisted for review. */
  proposeCharacterProfileAndWait(
    profile: CharacterVerificationProposalInput,
    timeoutMs = 15_000,
  ): Promise<{ proposalId: string; characterId: string; characterName: string; fieldCount: number }> {
    this.requireConnectedPlayer('submit a character for GM verification');
    if (profile.version !== 3 || !profile.sourceProof) throw new Error('A fresh GM-issued character-verification challenge is required.');
    const message = makeEnvelope('character.profile.propose', { profile });
    const promise = new Promise<{ proposalId: string; characterId: string; characterName: string; fieldCount: number }>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingCharacterProposals.delete(message.messageId);
        reject(new Error('The GM did not confirm receipt of the character sheet. Check the connection and try again.'));
      }, Math.max(5_000, Math.min(60_000, timeoutMs)));
      this.pendingCharacterProposals.set(message.messageId, { characterId: profile.characterId, resolve, reject, timeout });
    });
    try {
      this.socket!.send(JSON.stringify(message));
    } catch (error) {
      const pending = this.pendingCharacterProposals.get(message.messageId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCharacterProposals.delete(message.messageId);
        pending.reject(error instanceof Error ? error : new Error('Could not send the character sheet for GM approval.'));
      }
    }
    return promise;
  }

  requestVerifiedDiceFieldRoll(request: VerifiedDiceFieldRollRequest): string {
    const messageId = globalThis.crypto.randomUUID();
    this.sendVerifiedDiceFieldRoll(request, messageId);
    return messageId;
  }

  /** Sends a sheet roll and resolves only when the host returns that exact request's result. */
  requestVerifiedDiceFieldRollAndWait(request: VerifiedDiceFieldRollRequest, timeoutMs = 30_000): Promise<SharedRollLogEntry | null> {
    const messageId = globalThis.crypto.randomUUID();
    const promise = new Promise<SharedRollLogEntry | null>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingDiceFieldRolls.delete(messageId);
        reject(new Error('The GM host did not return this dice roll result in time. Check the session connection and roll log.'));
      }, Math.max(5_000, Math.min(90_000, timeoutMs)));
      this.pendingDiceFieldRolls.set(messageId, { resolve, reject, timeout });
    });
    try {
      this.sendVerifiedDiceFieldRoll(request, messageId);
    } catch (error) {
      const pending = this.pendingDiceFieldRolls.get(messageId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingDiceFieldRolls.delete(messageId);
        pending.reject(error instanceof Error ? error : new Error('Could not send the Forge statblock roll.'));
      }
    }
    return promise;
  }

  private sendVerifiedDiceFieldRoll(request: VerifiedDiceFieldRollRequest, messageId: string): void {
    this.requireConnectedPlayer('roll from a Forge statblock link');
    if (!isOpaqueCharacterId(request.characterId) || !request.fieldKey || request.fieldKey.length > 100
      || !request.characterName.trim() || request.characterName.length > 80
      || !request.sourceRevision || request.sourceRevision.length > 128
      || !request.templateId || request.templateId.length > 128
      || (request.templateFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(request.templateFingerprint))
      || !request.referenceValues || typeof request.referenceValues !== 'object' || Array.isArray(request.referenceValues)
      || Object.keys(request.referenceValues).length > 80
      || Object.values(request.referenceValues).some((value) => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000_000)
      || (request.linkFormula !== undefined && (typeof request.linkFormula !== 'string' || !request.linkFormula.trim() || request.linkFormula.length > 500))
      || (request.linkLabel !== undefined && (typeof request.linkLabel !== 'string' || !request.linkLabel.trim() || request.linkLabel.length > 80))
      || (request.prependTemplateDefaultDice !== undefined && typeof request.prependTemplateDefaultDice !== 'boolean')
      || (request.prependTemplateDefaultDice === true && !request.linkFormula?.trim())
      || (request.requestedAdvantage !== undefined && request.requestedAdvantage !== 'advantage' && request.requestedAdvantage !== 'disadvantage')
      || !isRollVisibility(request.visibility)) {
      throw new Error('The Forge statblock roll-link request is incomplete or invalid.');
    }
    const message = makeEnvelope('dice.field.roll', request, messageId);
    this.socket!.send(JSON.stringify(message));
    this.update({ ...this.snapshot, notice: 'Forge statblock roll sent to the GM host.' });
  }

  setRestCommitHandler(handler: PlayerRestCommitHandler | null): void {
    this.restCommitHandler = handler;
  }

  async syncRestProfile(profile: RemoteRestProfile, publicCharacterId = profile.characterId): Promise<void> {
    this.requireConnectedPlayer('sync a Rest profile');
    if (!profile || profile.version !== 2 || !profile.characterId || !profile.snapshot?.revision
      || typeof profile.restFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(profile.restFingerprint)
      || !isOpaqueCharacterId(publicCharacterId)) {
      throw new Error('The local Forge Rest profile or its private character alias is invalid.');
    }
    const networkProfile: RemoteRestProfile = {
      ...structuredClone(profile),
      characterId: publicCharacterId,
      snapshot: { ...structuredClone(profile.snapshot), characterId: publicCharacterId },
    };
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingProfileSyncs.delete(requestId);
        reject(new Error('The host did not acknowledge the Rest profile sync.'));
      }, 10_000);
      this.pendingProfileSyncs.set(requestId, { characterId: publicCharacterId, resolve, reject, timeout });
    });
    this.socket!.send(JSON.stringify({ protocol: PROTOCOL_VERSION, type: 'rest.profile.sync', messageId: requestId, sentAt: Date.now(), payload: { profile: networkProfile } }));
    return promise;
  }

  requestForOthersTargets(sourceCharacterId: string): Promise<RestForOthersTarget[]> {
    this.requireConnectedPlayer('request authorized For Others targets');
    if (!isOpaqueCharacterId(sourceCharacterId)) throw new Error('The source character alias is invalid.');
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise<RestForOthersTarget[]>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingForOthersTargets.delete(requestId);
        reject(new Error('The host did not return the authorized For Others targets.'));
      }, 10_000);
      this.pendingForOthersTargets.set(requestId, { resolve, reject, timeout });
    });
    try {
      this.socket!.send(JSON.stringify(makeEnvelope('rest.for-others.targets.request', { sourceCharacterId }, requestId)));
    } catch (error) {
      const pending = this.pendingForOthersTargets.get(requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingForOthersTargets.delete(requestId);
        pending.reject(error instanceof Error ? error : new Error('Could not request For Others targets.'));
      }
    }
    return promise;
  }

  requestRest(request: RemoteRestRequest): Promise<{ committed: CommittedRemoteRest; updatedSnapshot: RestCharacterSnapshot | null }> {
    this.requireConnectedPlayer('request a Rest');
    if (!isOpaqueCharacterId(request.characterId) || !request.restButtonId || !request.expectedRevision || !request.idempotencyKey) {
      throw new Error('The Rest request is missing a character, button, revision or idempotency key.');
    }
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise<{ committed: CommittedRemoteRest; updatedSnapshot: RestCharacterSnapshot | null }>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRestRequests.delete(request.idempotencyKey);
        reject(new Error('The host did not finish the Rest transaction. Reconnect and retry with the same request ID.'));
      }, 60_000);
      this.pendingRestRequests.set(request.idempotencyKey, { requestId, resolve, reject, timeout, updatedSnapshot: null });
    });
    try {
      this.socket!.send(JSON.stringify({
        protocol: PROTOCOL_VERSION,
        type: 'rest.request',
        messageId: requestId,
        sentAt: Date.now(),
        payload: request,
      }));
    } catch (error) {
      const pending = this.pendingRestRequests.get(request.idempotencyKey);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingRestRequests.delete(request.idempotencyKey);
        pending.reject(error instanceof Error ? error : new Error('Could not send the Rest request.'));
      }
    }
    return promise;
  }

  private requireConnectedPlayer(action: string): void {
    if (this.snapshot.state !== 'connected' || this.snapshot.role !== 'player' || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error(`Connect to an approved GM session before you ${action}.`);
    }
  }


  requestDicePoolRoll(request: PlayerDicePoolRollRequest): string {
    this.requireConnectedPlayer('request a dice-pool roll');
    const characterId = request.characterId.trim().slice(0, 100);
    const characterName = request.characterName?.trim().slice(0, 80);
    const label = request.label.trim().slice(0, 40) || 'Dice Pool';
    const dicePool = normalizeManualDicePool(request.dicePool);
    const modifier = request.modifier ?? 0;
    // Validate modifier and pool locally. The host independently validates them
    // and constructs the executable formula; the client never sends a formula.
    const options = normalizeManualDicePoolOptions(request.options, dicePool);
    buildManualDicePoolFormula(dicePool, modifier, options);
    if ((request.templateId === undefined && request.templateFingerprint !== undefined)
      || (request.templateId !== undefined && (request.templateId.trim().length < 1 || request.templateId.length > 128
        || /[\\/\u0000-\u001f]/.test(request.templateId)))
      || (request.templateFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(request.templateFingerprint))) {
      throw new Error('The selected character Template identity is invalid.');
    }
    if (!characterId || /[\\/]/.test(characterId) || /\.md$/i.test(characterId)
      || !isRollVisibility(request.visibility)) {
      throw new Error('Choose a character display name or opaque alias, never a local Vault path, and a valid roll visibility.');
    }
    const messageId = globalThis.crypto.randomUUID();
    this.socket!.send(JSON.stringify({
      protocol: PROTOCOL_VERSION, type: 'dice.pool.request', messageId, sentAt: Date.now(),
      payload: { characterId, ...(characterName ? { characterName } : {}), label, dicePool, modifier, options, ...(request.templateId ? { templateId: request.templateId, ...(request.templateFingerprint ? { templateFingerprint: request.templateFingerprint } : {}) } : {}), visibility: request.visibility },
    }));
    this.update({ ...this.snapshot, notice: 'Dice-pool roll request sent. Waiting for the host.' });
    return messageId;
  }

  /** Sends a manual dice pool and waits for the matching GM result or GM-only acceptance. */
  requestDicePoolRollAndWait(
    request: PlayerDicePoolRollRequest,
    onRequestId?: (requestId: string) => void,
    timeoutMs = 30_000,
  ): Promise<SharedRollLogEntry | null> {
    this.requireConnectedPlayer('request a dice-pool roll');
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise<SharedRollLogEntry | null>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingDicePoolRolls.delete(requestId);
        reject(new Error('The GM host did not return this dice-pool result in time. Check the session connection and roll log.'));
      }, Math.max(5_000, Math.min(90_000, timeoutMs)));
      this.pendingDicePoolRolls.set(requestId, { resolve, reject, timeout });
    });
    try {
      const characterId = request.characterId.trim().slice(0, 100);
      const characterName = request.characterName?.trim().slice(0, 80);
      const label = request.label.trim().slice(0, 40) || 'Dice Pool';
      const dicePool = normalizeManualDicePool(request.dicePool);
      const modifier = request.modifier ?? 0;
      const options = normalizeManualDicePoolOptions(request.options, dicePool);
      buildManualDicePoolFormula(dicePool, modifier, options);
      if ((request.templateId === undefined && request.templateFingerprint !== undefined)
        || (request.templateId !== undefined && (request.templateId.trim().length < 1 || request.templateId.length > 128
          || /[\\/\u0000-\u001f]/.test(request.templateId)))
        || (request.templateFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(request.templateFingerprint))) {
        throw new Error('The selected character Template identity is invalid.');
      }
      if (!characterId || /[\\/]/.test(characterId) || /\.md$/i.test(characterId) || !isRollVisibility(request.visibility)) {
        throw new Error('Choose a character display name or opaque alias, never a local Vault path, and a valid roll visibility.');
      }
      this.socket!.send(JSON.stringify({
        protocol: PROTOCOL_VERSION, type: 'dice.pool.request', messageId: requestId, sentAt: Date.now(),
        payload: { characterId, ...(characterName ? { characterName } : {}), label, dicePool, modifier, options, ...(request.templateId ? { templateId: request.templateId, ...(request.templateFingerprint ? { templateFingerprint: request.templateFingerprint } : {}) } : {}), visibility: request.visibility },
      }));
      this.update({ ...this.snapshot, notice: 'Dice-pool roll request sent. Waiting for the host.' });
      onRequestId?.(requestId);
    } catch (error) {
      const pending = this.pendingDicePoolRolls.get(requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingDicePoolRolls.delete(requestId);
        pending.reject(error instanceof Error ? error : new Error('Could not send the dice-pool roll request.'));
      }
    }
    return promise;
  }

  async connect(options: PlayerConnectOptions): Promise<void> {
    this.disconnect();
    this.rollLog.length = 0;
    this.receivedEventIds.clear();
    this.restLog.length = 0;
    this.receivedRestEventIds.clear();
    this.verifiedProfiles.clear();
    this.approvedRestCharacterIds.clear();
    const hostUrl = normalizeWebSocketUrl(options.hostUrl);
    assertTransportPolicy(hostUrl);
    const certificateFingerprint = hostUrl.startsWith('wss:') && !options.transport ? normalizePinnedFingerprint(options.certificateFingerprint ?? '') : null;
    const sessionCode = options.sessionCode.trim().replace(/\s+/g, '').toUpperCase();
    const displayName = options.displayName.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40);
    const campaignReturnCode = options.campaignReturnCode?.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (campaignReturnCode !== undefined && !/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(campaignReturnCode)) {
      throw new Error('The campaign entry code is invalid.');
    }
    if (!/^[A-F0-9]{8}$/.test(sessionCode)) throw new Error('The session code must contain 8 hexadecimal characters.');
    if (!displayName) throw new Error('Enter a display name.');

    this.update({ state: 'connecting', hostUrl, certificateFingerprint, requestId: null, playerId: null, role: null, resumeToken: null, reason: null, notice: null, campaignRosterMember: false, campaignRequiresCharacterApproval: false, availableTemplates: [] });
    const socket = options.transport ?? (hostUrl.startsWith('wss:')
      ? await createPinnedTlsSocket(hostUrl, certificateFingerprint!)
      : new WebSocket(hostUrl));
    this.socket = socket;
    socket.addEventListener('message', (event) => this.handleMessage(event.data));

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.close();
        reject(new Error('The connection timed out. Check the address and firewall.'));
      }, 10_000);
      socket.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        socket.send(JSON.stringify(makeEnvelope('session.join', { sessionCode, displayName, ...(campaignReturnCode ? { campaignReturnCode } : {}) })));
        resolve();
      }, { once: true });
      socket.addEventListener('error', (event) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const detail = isRecord(event) && event.error instanceof Error ? event.error.message : 'Could not connect to the GM host.';
        reject(new Error(detail));
      }, { once: true });
      socket.addEventListener('close', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error('The server closed the connection before it opened.'));
        }
        if (this.socket === socket) {
          this.socket = null;
          if (this.snapshot.state !== 'rejected') this.update({ ...this.snapshot, state: 'disconnected' });
        }
      });
      // A relayed TLS tunnel may finish its inner handshake before this promise
      // attaches listeners. Readiness is level-triggered as well as event-driven.
      if ((socket as unknown as { readyState?: number }).readyState === WebSocket.CLOSED) {
        if (!settled) { settled = true; clearTimeout(timeout); reject(new Error('The secure transport closed before the session request could be sent.')); }
      } else if ((socket as unknown as { readyState?: number }).readyState === WebSocket.OPEN) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          socket.send(JSON.stringify(makeEnvelope('session.join', { sessionCode, displayName, ...(campaignReturnCode ? { campaignReturnCode } : {}) })));
          resolve();
        }
      }
    }).catch((error: unknown) => {
      if (this.socket === socket) this.socket = null;
      this.update({ ...this.snapshot, state: 'disconnected', reason: error instanceof Error ? error.message : String(error) });
      throw error;
    });
  }

  async resume(hostUrl: string, resumeToken: string, certificateFingerprint?: string, transport?: WebSocket): Promise<void> {
    this.closeCurrentSocket();
    this.verifiedProfiles.clear();
    this.approvedRestCharacterIds.clear();
    const normalized = normalizeWebSocketUrl(hostUrl);
    assertTransportPolicy(normalized);
    const normalizedFingerprint = normalized.startsWith('wss:') && !transport ? normalizePinnedFingerprint(certificateFingerprint ?? '') : null;
    if (resumeToken.length < 32 || resumeToken.length > 256) throw new Error('Invalid resume token.');
    this.update({ state: 'connecting', hostUrl: normalized, certificateFingerprint: normalizedFingerprint, requestId: null, playerId: null, role: null, resumeToken: null, reason: null, notice: null, campaignRosterMember: false, campaignRequiresCharacterApproval: false, availableTemplates: [] });
    const socket = transport ?? (normalized.startsWith('wss:')
      ? await createPinnedTlsSocket(normalized, normalizedFingerprint!)
      : new WebSocket(normalized));
    this.socket = socket;
    socket.addEventListener('message', (event) => this.handleMessage(event.data));
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.close();
        reject(new Error('The reconnection timed out.'));
      }, 10_000);
      socket.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        socket.send(JSON.stringify(makeEnvelope('session.resume', { resumeToken })));
        resolve();
      }, { once: true });
      socket.addEventListener('error', (event) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const detail = isRecord(event) && event.error instanceof Error ? event.error.message : 'Could not reconnect to the GM host.';
        reject(new Error(detail));
      }, { once: true });
      socket.addEventListener('close', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error('The host closed the reconnection before it opened.'));
        }
        if (this.socket === socket) this.socket = null;
        if (this.snapshot.state !== 'rejected') this.update({ ...this.snapshot, state: 'disconnected' });
      });
      if ((socket as unknown as { readyState?: number }).readyState === WebSocket.CLOSED) {
        if (!settled) { settled = true; clearTimeout(timeout); reject(new Error('The secure transport closed before the resume request could be sent.')); }
      } else if ((socket as unknown as { readyState?: number }).readyState === WebSocket.OPEN) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          socket.send(JSON.stringify(makeEnvelope('session.resume', { resumeToken })));
          resolve();
        }
      }
    }).catch((error: unknown) => {
      if (this.socket === socket) this.socket = null;
      this.update({ ...this.snapshot, state: 'disconnected', reason: error instanceof Error ? error.message : String(error) });
      throw error;
    });
  }

  /** Restore GM-persisted cloud history through the same validators and de-duplication path as live events. */
  restoreCloudHistory(messages: readonly string[]): void {
    for (const message of messages.slice(-1000)) this.handleMessage(message);
  }

  disconnect(): void {
    this.closeCurrentSocket();
    for (const [id, pending] of this.pendingCharacterChallenges) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Disconnected before the character-verification challenge arrived.'));
      this.pendingCharacterChallenges.delete(id);
    }
    for (const [id, pending] of this.pendingCharacterProposals) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Disconnected before the GM confirmed receipt of the character sheet.'));
      this.pendingCharacterProposals.delete(id);
    }
    for (const [id, pending] of this.pendingTemplateDiceSets) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Disconnected before the GM returned the Set Dice profile.'));
      this.pendingTemplateDiceSets.delete(id);
    }
    for (const [id, pending] of this.pendingProfileSyncs) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Disconnected before the Rest profile was synchronized.'));
      this.pendingProfileSyncs.delete(id);
    }
    for (const [id, pending] of this.pendingDiceFieldRolls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Disconnected before the GM returned the dice roll result.'));
      this.pendingDiceFieldRolls.delete(id);
    }
    for (const [id, pending] of this.pendingDicePoolRolls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Disconnected before the GM returned the dice-pool result.'));
      this.pendingDicePoolRolls.delete(id);
    }
    for (const [id, pending] of this.pendingRestRequests) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Disconnected while the Rest transaction was pending. Reconnect and retry with the same request ID.'));
      this.pendingRestRequests.delete(id);
    }
    for (const [id, pending] of this.pendingForOthersTargets) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Disconnected before authorized For Others targets arrived.'));
      this.pendingForOthersTargets.delete(id);
    }
    for (const [id] of this.pendingSessionTemplatePackages) this.rejectPendingSessionTemplatePackage(id, new Error('Disconnected before the session Template download completed.'));
    this.approvedRestCharacterIds.clear();
    this.update({ state: 'disconnected', hostUrl: null, certificateFingerprint: null, requestId: null, playerId: null, role: null, resumeToken: null, reason: null, notice: null, campaignRosterMember: false, campaignRequiresCharacterApproval: false, availableTemplates: [] });
  }

  private closeCurrentSocket(): void {
    for (const [id] of this.pendingSessionTemplatePackages) this.rejectPendingSessionTemplatePackage(id, new Error('The connection changed before the session Template download completed.'));
    this.approvedRestCharacterIds.clear();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Player connection changing');
    for (const [id, pending] of this.pendingCharacterChallenges) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('The connection changed before the character-verification challenge arrived.'));
      this.pendingCharacterChallenges.delete(id);
    }
    for (const [id, pending] of this.pendingCharacterProposals) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('The connection changed before the GM confirmed receipt of the character sheet.'));
      this.pendingCharacterProposals.delete(id);
    }
    for (const [id, pending] of this.pendingTemplateDiceSets) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('The connection changed before the GM returned the Set Dice profile.'));
      this.pendingTemplateDiceSets.delete(id);
    }
    for (const [id, pending] of this.pendingDiceFieldRolls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('The connection changed before the GM returned the dice roll result.'));
      this.pendingDiceFieldRolls.delete(id);
    }
    for (const [id, pending] of this.pendingDicePoolRolls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('The connection changed before the GM returned the dice-pool result.'));
      this.pendingDicePoolRolls.delete(id);
    }
    this.update({ ...this.snapshot, state: 'disconnected' });
  }


  private handleSessionTemplatePackageStart(payload: Record<string, unknown>): void {
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
    const pending = this.pendingSessionTemplatePackages.get(requestId);
    if (!pending) return;
    if (payload.templateId !== pending.templateId || typeof payload.templateName !== 'string' || payload.templateName.length > 120
      || typeof payload.fileName !== 'string' || payload.fileName.length > 160 || !/^[^\\/:*?"<>|\u0000-\u001f]+\.forgetemplate$/i.test(payload.fileName)
      || typeof payload.templateFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(payload.templateFingerprint)
      || typeof payload.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(payload.sha256)
      || !Number.isInteger(payload.sizeBytes) || Number(payload.sizeBytes) < 1 || Number(payload.sizeBytes) > 512 * 1024
      || !Number.isInteger(payload.chunkCount) || Number(payload.chunkCount) < 1 || Number(payload.chunkCount) > 100) {
      this.rejectPendingSessionTemplatePackage(requestId, new Error('The GM sent an invalid session Template package header.'));
      return;
    }
    const approved = this.snapshot.availableTemplates.find((item) => item.templateId === pending.templateId);
    if (!approved || approved.fingerprint !== payload.templateFingerprint) {
      this.rejectPendingSessionTemplatePackage(requestId, new Error('The Template package no longer matches the GM-approved session catalog.'));
      return;
    }
    pending.header = {
      templateName: payload.templateName,
      fileName: payload.fileName,
      templateFingerprint: payload.templateFingerprint,
      sha256: payload.sha256,
      sizeBytes: Number(payload.sizeBytes),
      chunkCount: Number(payload.chunkCount),
    };
    void this.tryAssembleSessionTemplatePackage(requestId);
  }

  private handleSessionTemplatePackageChunk(payload: Record<string, unknown>): void {
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
    const pending = this.pendingSessionTemplatePackages.get(requestId);
    if (!pending) return;
    if (!Number.isInteger(payload.index) || Number(payload.index) < 0 || Number(payload.index) >= 100
      || typeof payload.data !== 'string' || payload.data.length < 1 || payload.data.length > 9_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.data)) {
      this.rejectPendingSessionTemplatePackage(requestId, new Error('The GM sent an invalid Template package chunk.'));
      return;
    }
    const index = Number(payload.index);
    const previous = pending.chunks.get(index);
    if (previous && previous !== payload.data) {
      this.rejectPendingSessionTemplatePackage(requestId, new Error('The GM sent conflicting Template package chunks.'));
      return;
    }
    pending.chunks.set(index, payload.data);
    if (pending.chunks.size > 100) {
      this.rejectPendingSessionTemplatePackage(requestId, new Error('The Template package contains too many chunks.'));
      return;
    }
    void this.tryAssembleSessionTemplatePackage(requestId);
  }

  private async tryAssembleSessionTemplatePackage(requestId: string): Promise<void> {
    const pending = this.pendingSessionTemplatePackages.get(requestId);
    const header = pending?.header;
    if (!pending || !header || pending.chunks.size !== header.chunkCount) return;
    try {
      const encoded = Array.from({ length: header.chunkCount }, (_, index) => {
        const chunk = pending.chunks.get(index);
        if (!chunk) throw new Error('The Template package is missing a chunk.');
        return chunk;
      }).join('');
      const binary = atob(encoded);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      if (bytes.byteLength !== header.sizeBytes) throw new Error('The Template package size does not match the GM metadata.');
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const sha256 = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
      if (sha256 !== header.sha256) throw new Error('The Template package failed SHA-256 integrity verification.');
      const contents = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const result: ForgeSessionTemplatePackageV1 = {
        version: 1,
        templateId: pending.templateId,
        templateName: header.templateName,
        fileName: header.fileName,
        templateFingerprint: header.templateFingerprint,
        sha256: header.sha256,
        sizeBytes: header.sizeBytes,
        contents,
      };
      clearTimeout(pending.timeout);
      this.pendingSessionTemplatePackages.delete(requestId);
      pending.resolve(result);
    } catch (error) {
      this.rejectPendingSessionTemplatePackage(requestId, error instanceof Error ? error : new Error('Could not assemble the session Template package.'));
    }
  }

  private rejectPendingSessionTemplatePackage(requestId: string, error: Error): void {
    const pending = this.pendingSessionTemplatePackages.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pendingSessionTemplatePackages.delete(requestId);
    pending.reject(error);
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string' || raw.length > 16 * 1024) {
      this.emit({ type: 'error', message: 'The host sent an invalid or oversized message.' });
      return;
    }
    let message: unknown;
    try { message = JSON.parse(raw); } catch {
      this.emit({ type: 'error', message: 'The host sent invalid JSON.' });
      return;
    }
    if (!isRecord(message) || message.protocol !== PROTOCOL_VERSION || typeof message.type !== 'string' || !isRecord(message.payload)) {
      this.emit({ type: 'error', message: 'The host sent an unsupported protocol message.' });
      return;
    }
    const payload = message.payload;
    if (message.type === 'session.pending' && typeof payload.requestId === 'string') {
      this.update({ ...this.snapshot, state: 'pending', requestId: payload.requestId, reason: null });
    } else if (message.type === 'session.approved'
      && typeof payload.playerId === 'string'
      && typeof payload.resumeToken === 'string'
      && (payload.role === 'gm' || payload.role === 'player' || payload.role === 'observer')) {
      this.update({ ...this.snapshot, state: 'connected', playerId: payload.playerId, resumeToken: payload.resumeToken, role: payload.role, reason: null, notice: null, campaignRosterMember: payload.campaignRosterMember === true, campaignRequiresCharacterApproval: payload.campaignRequiresCharacterApproval === true, availableTemplates: normalizeSessionTemplateDescriptors(payload.availableTemplates) });
    } else if (message.type === 'session.rejected') {
      const reason = typeof payload.reason === 'string' ? payload.reason.slice(0, 200) : 'The GM rejected the connection.';
      this.update({ ...this.snapshot, state: 'rejected', reason });
    } else if (message.type === 'template.catalog.updated' && Array.isArray(payload.templates)) {
      this.update({ ...this.snapshot, availableTemplates: normalizeSessionTemplateDescriptors(payload.templates) });
    } else if (message.type === 'template.package.start' && typeof payload.requestId === 'string') {
      this.handleSessionTemplatePackageStart(payload);
    } else if (message.type === 'template.package.chunk' && typeof payload.requestId === 'string') {
      this.handleSessionTemplatePackageChunk(payload);
    } else if (message.type === 'template.dice-set.response' && typeof payload.requestId === 'string') {
      const pending = this.pendingTemplateDiceSets.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingTemplateDiceSets.delete(payload.requestId);
        const validIdentity = payload.templateId === pending.templateId
          && typeof payload.templateFingerprint === 'string' && /^[a-f0-9]{64}$/.test(payload.templateFingerprint)
          && (pending.expectedFingerprint === undefined || pending.expectedFingerprint === payload.templateFingerprint);
        if (validIdentity && isForgeTemplateDiceSet(payload.diceSet)) pending.resolve(structuredClone(payload.diceSet));
        else pending.reject(new Error('The GM returned a Set Dice profile for a different or invalid Template.'));
      }
    } else if (message.type === 'character.profile.challenge'
      && typeof payload.requestId === 'string' && isRecord(payload.challenge)
      && typeof payload.challenge.challengeId === 'string' && typeof payload.challenge.nonce === 'string'
      && typeof payload.challenge.issuedAt === 'number' && typeof payload.challenge.expiresAt === 'number') {
      const pending = this.pendingCharacterChallenges.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCharacterChallenges.delete(payload.requestId);
        pending.resolve(payload.challenge as unknown as CharacterVerificationChallenge);
      }
    } else if (message.type === 'character.profile.pending') {
      const characterName = typeof payload.characterName === 'string' ? payload.characterName : 'Character';
      const characterId = typeof payload.characterId === 'string' ? payload.characterId : '';
      const proposalId = typeof payload.proposalId === 'string' ? payload.proposalId : '';
      const fieldCount = typeof payload.fieldCount === 'number' ? payload.fieldCount : 0;
      const pendingProposal = typeof payload.requestId === 'string' ? this.pendingCharacterProposals.get(payload.requestId) : undefined;
      if (pendingProposal) {
        clearTimeout(pendingProposal.timeout);
        this.pendingCharacterProposals.delete(payload.requestId as string);
        if (pendingProposal.characterId === characterId && proposalId) {
          pendingProposal.resolve({ proposalId, characterId, characterName, fieldCount });
        } else {
          pendingProposal.reject(new Error('The GM acknowledged a different character profile than the one submitted.'));
        }
      }
      if (characterId) this.verifiedProfiles.delete(characterId);
      this.update({ ...this.snapshot, campaignRequiresCharacterApproval: this.snapshot.campaignRosterMember && this.verifiedProfiles.size === 0, notice: `${characterName} submitted ${fieldCount} Dice Fields for GM verification. Waiting for GM approval.` });
    } else if (message.type === 'character.profile.approved' && isPublicApprovedCharacterProfile(payload.profile)) {
      this.verifiedProfiles.set(payload.profile.characterId, structuredClone(payload.profile));
      this.update({ ...this.snapshot, campaignRequiresCharacterApproval: false, notice: `The GM approved ${payload.profile.characterName}. Verified Dice Fields are now available.` });
    } else if (message.type === 'character.profile.rejected' && typeof payload.characterId === 'string') {
      this.verifiedProfiles.delete(payload.characterId);
      const reason = typeof payload.reason === 'string' ? payload.reason : 'The GM revoked this character verification.';
      this.update({ ...this.snapshot, campaignRequiresCharacterApproval: this.snapshot.campaignRosterMember && this.verifiedProfiles.size === 0, notice: reason });
    } else if (message.type === 'rest.approved.characters' && Array.isArray(payload.characterIds)) {
      this.approvedRestCharacterIds.clear();
      for (const characterId of payload.characterIds) {
        if (typeof characterId === 'string' && isOpaqueCharacterId(characterId)) this.approvedRestCharacterIds.add(characterId);
      }
      this.update({ ...this.snapshot });
    } else if (message.type === 'rest.for-others.targets' && typeof payload.requestId === 'string' && Array.isArray(payload.targets)) {
      const pending = this.pendingForOthersTargets.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingForOthersTargets.delete(payload.requestId);
        const targets = payload.targets.flatMap((target): RestForOthersTarget[] => {
          if (!isRecord(target) || typeof target.characterId !== 'string' || !isOpaqueCharacterId(target.characterId)
            || typeof target.characterName !== 'string' || typeof target.playerName !== 'string') return [];
          return [{ characterId: target.characterId, characterName: target.characterName.slice(0, 80), playerName: target.playerName.slice(0, 40) }];
        });
        pending.resolve(targets);
      }
    } else if (message.type === 'rest.profile.synced' && typeof payload.requestId === 'string') {
      const pending = this.pendingProfileSyncs.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingProfileSyncs.delete(payload.requestId);
        if (typeof payload.characterId === 'string' && isOpaqueCharacterId(payload.characterId)) this.approvedRestCharacterIds.add(payload.characterId);
        pending.resolve();
      }
    } else if (message.type === 'rest.state.approved' && typeof payload.characterId === 'string') {
      if (isOpaqueCharacterId(payload.characterId)) this.approvedRestCharacterIds.add(payload.characterId);
      this.update({ ...this.snapshot, notice: 'The GM approved this character’s initial Rest Resources and Counters. Retry the Rest action to synchronize the approved state.' });
    } else if (message.type === 'rest.state.rejected' && typeof payload.characterId === 'string') {
      this.approvedRestCharacterIds.delete(payload.characterId);
      const reason = typeof payload.reason === 'string' ? payload.reason.slice(0, 200) : 'The GM rejected the Rest state.';
      this.update({ ...this.snapshot, notice: reason });
    } else if (message.type === 'rest.prepared' && isRecord(payload.prepared)) {
      void this.applyPreparedRest(payload.prepared as unknown as PreparedRemoteRest);
    } else if (message.type === 'rest.for-others.prepared' && isRecord(payload.delivery)) {
      void this.applyPreparedForOthers(payload.delivery as unknown as ForOthersParticipantDelivery);
    } else if (message.type === 'rest.for-others.status' && typeof payload.message === 'string') {
      this.update({ ...this.snapshot, notice: payload.message.slice(0, 240) });
    } else if (message.type === 'rest.committed' && isRecord(payload.committed)) {
      const committed = payload.committed as unknown as CommittedRemoteRest;
      if (isSharedRestLogEntry(committed.entry) && !this.receivedRestEventIds.has(committed.entry.eventId)) {
        this.receivedRestEventIds.add(committed.entry.eventId);
        this.restLog.push(structuredClone(committed.entry));
        while (this.restLog.length > 500) {
          const removed = this.restLog.shift();
          if (removed) this.receivedRestEventIds.delete(removed.eventId);
        }
      }
      const pending = this.pendingRestRequests.get(committed.entry?.idempotencyKey);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingRestRequests.delete(committed.entry.idempotencyKey);
        pending.resolve({ committed, updatedSnapshot: pending.updatedSnapshot });
        this.update({ ...this.snapshot, notice: 'Rest completed and synchronized with the host.' });
      } else if (committed.entry?.forOthers) {
        this.update({ ...this.snapshot, notice: `A coordinated Rest action for ${committed.entry.forOthers.targetCharacterName} was completed.` });
      } else {
        this.update({ ...this.snapshot, notice: 'A pending Rest operation was recovered and synchronized with the host.' });
      }
    } else if (message.type === 'roll.accepted') {
      const visibility = isRollVisibility(payload.visibility) ? payload.visibility : 'public';
      if (visibility === 'gm-only' && typeof payload.requestId === 'string') {
        const poolPending = this.pendingDicePoolRolls.get(payload.requestId);
        if (poolPending) {
          clearTimeout(poolPending.timeout);
          this.pendingDicePoolRolls.delete(payload.requestId);
          poolPending.resolve(null);
        }
        const fieldPending = this.pendingDiceFieldRolls.get(payload.requestId);
        if (fieldPending) {
          clearTimeout(fieldPending.timeout);
          this.pendingDiceFieldRolls.delete(payload.requestId);
          fieldPending.resolve(null);
        }
      }
      this.update({ ...this.snapshot, notice: visibility === 'gm-only' ? 'Roll sent to the GM only.' : 'Roll accepted by the host.' });
    } else if (message.type === 'campaign.return.accepted' && typeof payload.requestId === 'string'
      && typeof payload.campaignId === 'string' && typeof payload.campaignName === 'string' && typeof payload.playerName === 'string') {
      const pending = this.pendingCampaignReturns.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCampaignReturns.delete(payload.requestId);
        pending.resolve({ campaignId: payload.campaignId, campaignName: payload.campaignName, playerName: payload.playerName });
      }
      const campaignRosterMember = typeof payload.campaignRosterMember === 'boolean'
        ? payload.campaignRosterMember : this.snapshot.campaignRosterMember;
      const campaignRequiresCharacterApproval = typeof payload.campaignRequiresCharacterApproval === 'boolean'
        ? payload.campaignRequiresCharacterApproval : this.snapshot.campaignRequiresCharacterApproval;
      if (campaignRosterMember && campaignRequiresCharacterApproval) this.verifiedProfiles.clear();
      this.update({
        ...this.snapshot,
        campaignRosterMember,
        campaignRequiresCharacterApproval,
        notice: campaignRequiresCharacterApproval
          ? `You rejoined campaign ${payload.campaignName}. Submit a character sheet for GM approval before using campaign rolls.`
          : `You rejoined campaign ${payload.campaignName}.`,
      });
    } else if (message.type === 'request.rejected') {
      const reason = typeof payload.reason === 'string' ? payload.reason.slice(0, 240) : 'The host rejected the request.';
      const rejectionCode = typeof payload.code === 'string' ? payload.code.slice(0, 80) : null;
      if (typeof payload.requestId === 'string') {
        const challenge = this.pendingCharacterChallenges.get(payload.requestId);
        if (challenge) {
          clearTimeout(challenge.timeout);
          this.pendingCharacterChallenges.delete(payload.requestId);
          challenge.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const characterProposal = this.pendingCharacterProposals.get(payload.requestId);
        if (characterProposal) {
          clearTimeout(characterProposal.timeout);
          this.pendingCharacterProposals.delete(payload.requestId);
          characterProposal.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const campaignReturn = this.pendingCampaignReturns.get(payload.requestId);
        if (campaignReturn) { clearTimeout(campaignReturn.timeout); this.pendingCampaignReturns.delete(payload.requestId); campaignReturn.reject(new PlayerRequestRejectedError(reason, rejectionCode)); }
        const templatePackage = this.pendingSessionTemplatePackages.get(payload.requestId);
        if (templatePackage) this.rejectPendingSessionTemplatePackage(payload.requestId, new PlayerRequestRejectedError(reason, rejectionCode));
        const diceSet = this.pendingTemplateDiceSets.get(payload.requestId);
        if (diceSet) {
          clearTimeout(diceSet.timeout);
          this.pendingTemplateDiceSets.delete(payload.requestId);
          diceSet.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const targetRequest = this.pendingForOthersTargets.get(payload.requestId);
        if (targetRequest) {
          clearTimeout(targetRequest.timeout);
          this.pendingForOthersTargets.delete(payload.requestId);
          targetRequest.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const profile = this.pendingProfileSyncs.get(payload.requestId);
        if (profile) {
          clearTimeout(profile.timeout);
          this.pendingProfileSyncs.delete(payload.requestId);
          if (rejectionCode === 'rest-state-approval-required') this.approvedRestCharacterIds.delete(profile.characterId);
          profile.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const diceRoll = this.pendingDiceFieldRolls.get(payload.requestId);
        if (diceRoll) {
          clearTimeout(diceRoll.timeout);
          this.pendingDiceFieldRolls.delete(payload.requestId);
          diceRoll.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const dicePoolRoll = this.pendingDicePoolRolls.get(payload.requestId);
        if (dicePoolRoll) {
          clearTimeout(dicePoolRoll.timeout);
          this.pendingDicePoolRolls.delete(payload.requestId);
          dicePoolRoll.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        for (const [key, pending] of this.pendingRestRequests) {
          if (pending.requestId !== payload.requestId) continue;
          clearTimeout(pending.timeout);
          this.pendingRestRequests.delete(key);
          pending.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
      }
      this.update({ ...this.snapshot, notice: reason });
    } else if (message.type === 'roll.result' && isSharedRollLogEntry(payload.entry)) {
      const entry = payload.entry;
      const pending = this.pendingDiceFieldRolls.get(entry.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingDiceFieldRolls.delete(entry.requestId);
        pending.resolve(structuredClone(entry));
      }
      const poolPending = this.pendingDicePoolRolls.get(entry.requestId);
      if (poolPending) {
        clearTimeout(poolPending.timeout);
        this.pendingDicePoolRolls.delete(entry.requestId);
        poolPending.resolve(structuredClone(entry));
      }
      if (payload.replayed !== true) {
        this.update({ ...this.snapshot, notice: `Roll result received: ${entry.label} — ${entry.result.total}.` });
      }
      if (!this.receivedEventIds.has(entry.eventId)) {
        this.receivedEventIds.add(entry.eventId);
        this.rollLog.push(structuredClone(entry));
        while (this.rollLog.length > 500) {
          const removed = this.rollLog.shift();
          if (removed) this.receivedEventIds.delete(removed.eventId);
        }
      }
    }
    this.emit({ type: 'message', messageType: message.type, payload });
  }

  private async applyPreparedRest(prepared: PreparedRemoteRest): Promise<void> {
    const pending = this.pendingRestRequests.get(prepared.idempotencyKey);
    // A prepared operation can be replayed after this player restarts Obsidian, when the
    // in-memory request promise no longer exists. The GM's persisted operation plus the
    // Forge's durable receipt are sufficient to recover it safely.
    if ((pending && pending.requestId !== prepared.requestId)
      || (!pending && this.snapshot.state !== 'connected')
      || typeof prepared.idempotencyKey !== 'string' || prepared.idempotencyKey.length < 1
      || typeof prepared.requestId !== 'string' || typeof prepared.characterId !== 'string'
      || !prepared.commitRequest || prepared.commitRequest.idempotencyKey !== prepared.idempotencyKey
      || prepared.commitRequest.characterId !== prepared.characterId
      || this.applyingPreparedRest.has(prepared.idempotencyKey)) return;
    if (!this.restCommitHandler) {
      this.socket?.send(JSON.stringify(makeEnvelope('rest.commit.ack', {
        idempotencyKey: prepared.idempotencyKey,
        characterId: prepared.characterId,
        success: false,
        reason: 'The Statblock Forge commit handler is not available on this player client.',
      })));
      return;
    }
    this.applyingPreparedRest.add(prepared.idempotencyKey);
    try {
      const outcome = await this.restCommitHandler(prepared.commitRequest, prepared.characterName);
      if (pending) pending.updatedSnapshot = outcome.updatedSnapshot;
      this.socket?.send(JSON.stringify(makeEnvelope('rest.commit.ack', {
        idempotencyKey: prepared.idempotencyKey,
        characterId: prepared.characterId,
        success: true,
        updatedProfile: outcome.updatedProfile,
      })));
      if (!pending) this.update({ ...this.snapshot, notice: 'Recovered a pending Rest operation from the GM host.' });
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 240) : 'The local Forge Rest commit failed.';
      this.socket?.send(JSON.stringify(makeEnvelope('rest.commit.ack', {
        idempotencyKey: prepared.idempotencyKey,
        characterId: prepared.characterId,
        success: false,
        reason,
      })));
      if (!pending) this.update({ ...this.snapshot, notice: `A pending Rest operation still needs attention: ${reason}` });
    } finally {
      this.applyingPreparedRest.delete(prepared.idempotencyKey);
    }
  }

  private async applyPreparedForOthers(delivery: ForOthersParticipantDelivery): Promise<void> {
    const connectedPlayerId = this.snapshot.playerId;
    const valid = delivery && typeof delivery === 'object'
      && typeof delivery.transactionId === 'string' && delivery.transactionId.length <= 128
      && typeof delivery.parentIdempotencyKey === 'string' && delivery.parentIdempotencyKey.length <= 128
      && (delivery.participantRole === 'source' || delivery.participantRole === 'target')
      && delivery.participantPlayerId === connectedPlayerId
      && typeof delivery.otherCharacterName === 'string'
      && delivery.prepared && typeof delivery.prepared === 'object'
      && delivery.prepared.characterId && isOpaqueCharacterId(delivery.prepared.characterId)
      && delivery.prepared.idempotencyKey
      && delivery.prepared.commitRequest?.characterId === delivery.prepared.characterId
      && delivery.prepared.commitRequest?.idempotencyKey === delivery.prepared.idempotencyKey;
    if (!valid) return;
    const acknowledge = (success: boolean, updatedProfile?: RemoteRestProfile, reason?: string): void => {
      this.socket?.send(JSON.stringify(makeEnvelope('rest.for-others.commit.ack', {
        transactionId: delivery.transactionId,
        parentIdempotencyKey: delivery.parentIdempotencyKey,
        participantRole: delivery.participantRole,
        characterId: delivery.prepared.characterId,
        success,
        ...(updatedProfile ? { updatedProfile } : {}),
        ...(reason ? { reason: reason.slice(0, 240) } : {}),
      })));
    };
    if (!this.restCommitHandler) {
      acknowledge(false, undefined, 'The Statblock Forge commit handler is not available on this player client.');
      return;
    }
    this.update({ ...this.snapshot, notice: delivery.participantRole === 'target'
      ? `Applying ${delivery.otherCharacterName}’s approved Rest action to your character…`
      : `Applying your Rest and coordinating with ${delivery.otherCharacterName}…` });
    try {
      const outcome = await this.restCommitHandler(delivery.prepared.commitRequest, delivery.prepared.characterName);
      if (delivery.participantRole === 'source') {
        const pending = this.pendingRestRequests.get(delivery.parentIdempotencyKey);
        if (pending) pending.updatedSnapshot = outcome.updatedSnapshot;
      }
      acknowledge(true, outcome.updatedProfile);
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 240) : 'The local Forge commit failed.';
      acknowledge(false, undefined, reason);
      this.update({ ...this.snapshot, notice: `The coordinated Rest is paused: ${reason}` });
    }
  }

  private update(snapshot: PlayerSessionSnapshot): void {
    this.snapshot = snapshot;
    this.emit({ type: 'state', snapshot: this.getSnapshot() });
  }

  private emit(event: PlayerClientEvent): void {
    try { this.onEvent(event); } catch { /* A view callback must not break the connection. */ }
  }
}

export { normalizeWebSocketUrl };
