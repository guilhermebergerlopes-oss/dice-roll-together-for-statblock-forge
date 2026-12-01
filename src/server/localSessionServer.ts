import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createServer as createSecureServer } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketPeer } from './network/webSocketPeer.ts';
import type { SessionPeer } from './sessionPeer.ts';
import { parseForgeDiceFormula } from '../core/formula/parser.ts';
import { applyRequestedAdvantage, isRequestedAdvantage, type RequestedAdvantage } from '../core/formula/advantage.ts';
import type { RolledFormula } from '../core/formula/types.ts';
import { rollForgeFormula, rollForgeFormulaWithDiceSet } from '../core/formula/roller.ts';
import { evaluatePostRollRules, type PostRollDieGroupDefinition, type PostRollRule } from '../core/formula/postRoll.ts';
import { applyManualDicePoolSetDiceAppearance, buildManualDicePoolFormula } from '../core/formula/dicePool.ts';
import { RollLogStore, isRollVisibility, type SharedRollLogEntry } from '../roll-log/model.ts';
import { PROTOCOL_VERSION, type ProtocolEnvelope } from './protocol/messages.ts';
import { RestSessionAuthority, RestStateApprovalRequiredError, type RemoteRestRequest, type PreparedRemoteRest, type CommittedRemoteRest, type RestStateApprovalProposal, type RestCharacterDirectoryEntry, type ForOthersGrant, type ForOthersParticipantDelivery, type PreparedForOthersRemoteRest, type PendingRestOperationSummary } from './rest/restSessionAuthority.ts';
import { createTrustedRestTemplateProjection, isRemoteRestProfile } from '../rest/remoteProfile.ts';
import type { RestFieldDefinition } from '../rest/engine.ts';
import type { SharedRestLogEntry } from '../roll-log/restModel.ts';
import { isPersistedHostStateV1, type HostStatePersistence, type PersistedHostStateV1 } from './persistence.ts';
import { VerifiedCharacterProfileRegistry, resolveApprovedDiceFieldFormula, toPublicApprovedCharacterProfile, type CharacterVerificationProposalInput } from './verification/verifiedCharacterProfiles.ts';
import { isOpaqueCharacterId } from '../security/opaqueCharacterId.ts';
import { createEphemeralTlsIdentity, type EphemeralTlsIdentity } from '../security/ephemeralTlsIdentity.ts';
import { isValidHostTlsIdentity } from '../security/hostTlsIdentityVault.ts';
import { FORGE_GENERIC_ROLL_LINK_FIELD_KEY, isForgeTemplateDiceSet, type ForgeTemplateDiceSetContract, type ForgeTemplateRollContract } from '../integration/statblock-forge/templateContracts.ts';
import { prependTemplateDefaultDiceToQueuedFormula } from '../integration/statblock-forge/queuedRollFormula.ts';
import { campaignSheetApprovalRequired } from '../campaigns/approvalPolicy.ts';
import type { ForgeSessionTemplatePackageV1, ForgeSessionTemplateDescriptor } from '../integration/statblock-forge/contracts.ts';

const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_PORT = 8765;
const DEFAULT_MAX_PLAYERS = 8;
const DEFAULT_JOIN_TIMEOUT_MS = 60_000;
const MESSAGE_WINDOW_MS = 10_000;
const MESSAGE_LIMIT_PER_WINDOW = 30;
const GLOBAL_JOIN_LIMIT_PER_MINUTE = 12;
const MAX_OPEN_PEERS = 48;
const FIRST_MESSAGE_TIMEOUT_MS = 10_000;
const ROLL_WINDOW_MS = 10_000;
const ROLL_LIMIT_PER_WINDOW = 10;
const PROFILE_PROPOSAL_WINDOW_MS = 60_000;
const PROFILE_PROPOSAL_LIMIT_PER_WINDOW = 3;
const MAX_SESSION_TEMPLATE_PACKAGE_BYTES = 512 * 1024;
const SESSION_TEMPLATE_PACKAGE_CHUNK_CHARACTERS = 9_000;

export interface LocalSessionServerOptions {
  port?: number;
  bindAddress?: string;
  maxPlayers?: number;
  joinTimeoutMs?: number;
  /** Optional GM-owned identity, normally decrypted locally from the encrypted plugin vault. */
  tlsIdentity?: EphemeralTlsIdentity;
  /** True when the identity is encrypted at rest and intended to survive host restarts. */
  tlsIdentityPersistent?: boolean;
}


export interface HostAtlasRollRequest {
  formula: string;
  diceSet?: ForgeTemplateDiceSetContract;
  characterId: string;
  characterName: string;
  fieldLabel: string;
  /** Local GM note path only; never populated for a remote player's character. */
  localCharacterPath?: string;
}

export type HostAtlasRollExecutor = (request: HostAtlasRollRequest) => Promise<RolledFormula | null> | RolledFormula | null;

export interface HostAddress {
  address: string;
  family: 'IPv4' | 'IPv6';
  interfaceName: string;
}

export interface PendingJoinRequest {
  requestId: string;
  displayName: string;
  remoteAddress: string;
  requestedAt: number;
}

export interface HostPlayerSnapshot {
  playerId: string;
  displayName: string;
  online: boolean;
  connectedAt: number;
  lastSeenAt: number;
  /** Stable campaign roster entry, present only after a GM-issued campaign code is redeemed. */
  campaignRosterId?: string;
}

export interface LocalSessionSnapshot {
  running: boolean;
  sessionId: string | null;
  sessionCode: string | null;
  port: number | null;
  bindAddress: string | null;
  addresses: HostAddress[];
  pending: PendingJoinRequest[];
  players: HostPlayerSnapshot[];
  maxPlayers: number;
  recoveredFromDisk: boolean;
  persistenceError: string | null;
  tlsFingerprint: string | null;
  tlsIdentityPersistent: boolean;
}

export type HostServerEvent =
  | { type: 'started'; snapshot: LocalSessionSnapshot }
  | { type: 'stopped' }
  | { type: 'join-request'; request: PendingJoinRequest }
  | { type: 'join-expired'; requestId: string; displayName: string }
  | { type: 'player-connected'; player: HostPlayerSnapshot }
  | { type: 'player-disconnected'; player: HostPlayerSnapshot }
  | { type: 'server-error'; message: string }
  | { type: 'roll-created'; entry: SharedRollLogEntry; presentation?: 'custom-dice-pool' }
  | { type: 'rest-created'; entry: SharedRestLogEntry }
  | { type: 'for-others-permissions-changed' }
  | { type: 'rest-state-proposed'; proposalId: string }
  | { type: 'rest-state-approved'; proposalId: string }
  | { type: 'rest-state-rejected'; proposalId: string }
  | { type: 'character-profile-proposed'; proposalId: string }
  | { type: 'character-profile-approved'; profileId: string }
  | { type: 'character-profile-rejected'; proposalId: string };

interface PendingJoin extends PendingJoinRequest {
  peer: SessionPeer;
  timeout: ReturnType<typeof setTimeout>;
  /** Reused when a campaign entry code identifies a player already known to this host. */
  playerId?: string;
  /** Stable campaign roster entry; avoids ambiguous matching by display name. */
  campaignRosterId?: string;
  /** True until a GM approves this roster member's first campaign character sheet. */
  campaignFirstEntry?: boolean;
}

interface HostPlayer extends HostPlayerSnapshot {
  tokenHash: string;
  peer: SessionPeer | null;
  rollTimes: number[];
  processedRollRequestIds: Set<string>;
  restTimes: number[];
}

interface ProtocolInput {
  protocol: number;
  type: string;
  messageId: string;
  sentAt: number;
  payload: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isProtocolInput(value: unknown): value is ProtocolInput {
  if (!isRecord(value) || !isRecord(value.payload)) return false;
  return value.protocol === PROTOCOL_VERSION
    && typeof value.type === 'string'
    && typeof value.messageId === 'string'
    && value.messageId.length >= 1
    && value.messageId.length <= 100
    && typeof value.sentAt === 'number'
    && Number.isFinite(value.sentAt);
}

function envelope<TPayload>(type: string, payload: TPayload): ProtocolEnvelope<string, TPayload> {
  return { protocol: PROTOCOL_VERSION, type, messageId: randomUUID(), sentAt: Date.now(), payload };
}

function cleanDisplayName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40);
  return name.length > 0 ? name : null;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function equalSecret(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function createSessionCode(): string {
  return randomBytes(4).toString('hex').toUpperCase();
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Native WebSocket clients do not send Origin.
  if (origin === 'app://obsidian.md') return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

function getLanAddresses(): HostAddress[] {
  const result: HostAddress[] = [];
  const interfaces = networkInterfaces();
  for (const [interfaceName, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue;
      if (entry.family !== 'IPv4' && entry.family !== 'IPv6') continue;
      result.push({ address: entry.address, family: entry.family, interfaceName });
    }
  }
  return result;
}

function jsonResponse(response: ServerResponse, status: number, value: unknown): void {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}

/**
 * GM-hosted LAN session server. Roll and Rest calculations execute on the host.
 */
export class LocalSessionServer {
  private httpServer: HttpsServer | null = null;
  private tlsIdentity: EphemeralTlsIdentity | null = null;
  private tlsIdentityPersistent = false;
  private readonly peers = new Set<SessionPeer>();
  private readonly pending = new Map<string, PendingJoin>();
  private readonly players = new Map<string, HostPlayer>();
  private rollLog = new RollLogStore();
  private restAuthority = new RestSessionAuthority();
  private verifiedCharacters = new VerifiedCharacterProfileRegistry();
  private readonly messageTimes = new WeakMap<SessionPeer, number[]>();
  private readonly firstMessageTimers = new WeakMap<SessionPeer, ReturnType<typeof setTimeout>>();
  private joinAttemptTimes: number[] = [];
  private readonly profileProposalTimes = new Map<string, number[]>();
  private readonly profileChallengeTimes = new Map<string, number[]>();
  private sessionId: string | null = null;
  private sessionCode: string | null = null;
  private listenPort: number | null = null;
  private bindAddress: string | null = null;
  private maxPlayers = DEFAULT_MAX_PLAYERS;
  private joinTimeoutMs = DEFAULT_JOIN_TIMEOUT_MS;
  private stopping = false;
  private readonly onEvent: (event: HostServerEvent) => void;
  private readonly persistence: HostStatePersistence | null;
  private readonly atlasRollExecutor: HostAtlasRollExecutor | null;
  private campaignReturnCodeHandler: ((playerId: string, displayName: string, code: string) => Promise<{ campaignId: string; campaignName: string; campaignPlayerId: string; playerName: string; previousPlayerId: string | null; firstCampaignEntry: boolean }>) | null = null;
  private campaignCharacterApprovalHandler: ((campaignRosterId: string) => Promise<void>) | null = null;
  private sessionTemplatePackageProvider: ((templateId: string) => Promise<ForgeSessionTemplatePackageV1 | null>) | null = null;
  private readonly templatePackageRequestTimes = new Map<string, number[]>();
  private readonly campaignRosterJoinLocks = new Set<string>();
  private readonly campaignReturnAttemptTimes = new Map<string, number[]>();
  private initialized = false;
  private initializationPromise: Promise<void> | null = null;
  private recoveredState = false;
  private recoveredFromDisk = false;
  private persistenceError: string | null = null;
  private persistenceQueue: Promise<void> = Promise.resolve();

  constructor(
    onEvent: (event: HostServerEvent) => void = () => undefined,
    persistence: HostStatePersistence | null = null,
    atlasRollExecutor: HostAtlasRollExecutor | null = null,
  ) {
    this.onEvent = onEvent;
    this.persistence = persistence;
    this.atlasRollExecutor = atlasRollExecutor;
  }

  setCampaignReturnCodeHandler(handler: ((playerId: string, displayName: string, code: string) => Promise<{ campaignId: string; campaignName: string; campaignPlayerId: string; playerName: string; previousPlayerId: string | null; firstCampaignEntry: boolean }>) | null): void {
    this.campaignReturnCodeHandler = handler;
  }

  setCampaignCharacterApprovalHandler(handler: ((campaignRosterId: string) => Promise<void>) | null): void {
    this.campaignCharacterApprovalHandler = handler;
  }

  setSessionTemplatePackageProvider(handler: ((templateId: string) => Promise<ForgeSessionTemplatePackageV1 | null>) | null): void {
    this.sessionTemplatePackageProvider = handler;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initializationPromise) return this.initializationPromise;
    this.initializationPromise = (async () => {
      if (!this.persistence) {
        this.initialized = true;
        return;
      }
      const stored = await this.persistence.loadHostState();
      if (stored !== null && stored !== undefined) {
        if (!isPersistedHostStateV1(stored)) {
          throw new Error('Saved Dice Roll Together host data is invalid or uses an unsupported schema. It was not overwritten.');
        }
        // Validate both state stores into temporary instances first. A corrupt Rest snapshot
        // must not leave only the Roll Log partially restored in memory.
        const restoredRollLog = new RollLogStore();
        restoredRollLog.restore(stored.rollLog);
        const restoredRestAuthority = new RestSessionAuthority();
        restoredRestAuthority.restoreState(stored.restAuthority);
        const restoredVerifiedCharacters = new VerifiedCharacterProfileRegistry();
        if (stored.verifiedCharacters) restoredVerifiedCharacters.restoreState(stored.verifiedCharacters);
        this.rollLog = restoredRollLog;
        this.restAuthority = restoredRestAuthority;
        this.verifiedCharacters = restoredVerifiedCharacters;
        this.players.clear();
        if (stored.resumeAvailable) {
          for (const record of stored.players) {
            this.players.set(record.playerId, {
              playerId: record.playerId,
              displayName: record.displayName,
              online: false,
              connectedAt: record.connectedAt,
              lastSeenAt: record.lastSeenAt,
              tokenHash: record.tokenHash,
              peer: null,
              rollTimes: [],
              processedRollRequestIds: new Set(record.processedRollRequestIds),
              restTimes: [],
              ...(record.campaignRosterId ? { campaignRosterId: record.campaignRosterId } : {}),
            });
          }
          this.recoveredState = true;
          this.recoveredFromDisk = true;
        } else {
          // Preserve the last finished session's history for viewing, but never revive its
          // player credentials or pending Rest state when the GM had explicitly ended it.
          this.restAuthority.clearActiveState();
          this.recoveredState = false;
          this.recoveredFromDisk = false;
        }
      }
      this.initialized = true;
      this.persistenceError = null;
    })().catch((error: unknown) => {
      this.persistenceError = error instanceof Error ? error.message : String(error);
      this.emit({ type: 'server-error', message: this.persistenceError });
      throw error;
    });
    try { await this.initializationPromise; }
    finally { this.initializationPromise = null; }
  }

  private exportPersistentState(): PersistedHostStateV1 {
    return {
      schemaVersion: 1,
      savedAt: Date.now(),
      resumeAvailable: this.recoveredState || this.running,
      players: [...this.players.values()].map((player) => ({
        playerId: player.playerId,
        displayName: player.displayName,
        connectedAt: player.connectedAt,
        lastSeenAt: player.lastSeenAt,
        tokenHash: player.tokenHash,
        processedRollRequestIds: [...player.processedRollRequestIds].slice(-500),
        ...(player.campaignRosterId ? { campaignRosterId: player.campaignRosterId } : {}),
      })),
      rollLog: this.rollLog.list(),
      restAuthority: this.restAuthority.exportState(),
      verifiedCharacters: this.verifiedCharacters.exportState(),
    };
  }

  private async persistNow(): Promise<void> {
    if (!this.persistence || !this.initialized) return;
    const operation = this.persistenceQueue.then(async () => {
      await this.persistence!.saveHostState(this.exportPersistentState());
      this.persistenceError = null;
    });
    this.persistenceQueue = operation.catch((error: unknown) => {
      this.persistenceError = error instanceof Error ? error.message : String(error);
      this.emit({ type: 'server-error', message: `Could not persist host state: ${this.persistenceError}` });
    });
    await operation;
  }

  private schedulePersist(): void {
    void this.persistNow().catch(() => undefined);
  }

  async flushPersistence(): Promise<void> {
    await this.persistenceQueue;
  }

  get running(): boolean {
    return this.httpServer?.listening === true;
  }

  async start(options: LocalSessionServerOptions = {}): Promise<LocalSessionSnapshot> {
    await this.initialize();
    if (this.running) return this.getSnapshot();
    if (this.httpServer) throw new Error('The previous host server is still stopping.');

    const wasRecovering = this.recoveredState || this.recoveredFromDisk;
    if (options.tlsIdentityPersistent === true && !options.tlsIdentity) {
      throw new Error('A persistent TLS identity must be explicitly unlocked and supplied by the GM plugin repository.');
    }
    const tlsIdentity = options.tlsIdentity ?? createEphemeralTlsIdentity();
    if (!isValidHostTlsIdentity(tlsIdentity)) throw new Error('The supplied host TLS identity is invalid or its certificate does not match the private key.');
    const port = options.port ?? DEFAULT_PORT;
    const bindAddress = options.bindAddress ?? '0.0.0.0';
    const maxPlayers = options.maxPlayers ?? DEFAULT_MAX_PLAYERS;
    const joinTimeoutMs = options.joinTimeoutMs ?? DEFAULT_JOIN_TIMEOUT_MS;
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be an integer from 0 to 65535.');
    if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 32) throw new Error('Maximum players must be between 1 and 32.');
    if (!Number.isInteger(joinTimeoutMs) || joinTimeoutMs < 5_000 || joinTimeoutMs > 10 * 60_000) throw new Error('Join timeout must be between 5 seconds and 10 minutes.');
    if (!bindAddress || bindAddress.length > 100) throw new Error('Invalid bind address.');

    this.maxPlayers = maxPlayers;
    this.joinTimeoutMs = joinTimeoutMs;
    if (!this.recoveredState) {
      this.profileProposalTimes.clear();
      this.players.clear();
      this.rollLog.clear();
      this.restAuthority.clear();
      this.verifiedCharacters.clear();
    }
    this.sessionId = randomUUID();
    this.sessionCode = createSessionCode();
    this.bindAddress = bindAddress;
    this.stopping = false;

    this.tlsIdentity = tlsIdentity;
    this.tlsIdentityPersistent = options.tlsIdentityPersistent === true;
    const server = createSecureServer({
      key: tlsIdentity.key,
      cert: tlsIdentity.cert,
      minVersion: 'TLSv1.2',
      maxVersion: 'TLSv1.3',
    }, (request, response) => this.handleHttp(request, response));
    this.httpServer = server;
    server.on('upgrade', (request, socket, head) => this.handleUpgrade(request, socket, head));
    server.on('error', (error: Error) => this.emit({ type: 'server-error', message: error.message }));

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
          server.off('listening', onListening);
          reject(error);
        };
        const onListening = (): void => {
          server.off('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, bindAddress);
      });
      const address = server.address() as AddressInfo | null;
      if (!address) throw new Error('Could not read the local server address.');
      this.listenPort = address.port;
      this.recoveredFromDisk = wasRecovering;
      this.recoveredState = false;
      await this.persistNow();
      const snapshot = this.getSnapshot();
      this.emit({ type: 'started', snapshot });
      return snapshot;
    } catch (error) {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      this.httpServer = null;
      this.sessionId = null;
      this.sessionCode = null;
      this.listenPort = null;
      this.bindAddress = null;
      this.tlsIdentity = null;
      this.tlsIdentityPersistent = false;
      this.recoveredState = wasRecovering;
      this.recoveredFromDisk = wasRecovering;
      throw error;
    }
  }

  async stop(options: { preserveSessionState?: boolean } = {}): Promise<void> {
    const server = this.httpServer;
    if (!server) {
      await this.persistNow();
      return;
    }
    this.stopping = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.peer.close(1001, 'Host stopped');
    }
    this.pending.clear();
    for (const peer of this.peers) peer.close(1001, 'Host stopped');
    this.peers.clear();
    for (const player of this.players.values()) {
      player.peer = null;
      player.online = false;
      player.lastSeenAt = Date.now();
    }
    this.joinAttemptTimes = [];

    await new Promise<void>((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
    this.httpServer = null;
    this.sessionId = null;
    this.sessionCode = null;
    this.listenPort = null;
    this.bindAddress = null;
    this.tlsIdentity = null;
    this.tlsIdentityPersistent = false;
    this.stopping = false;

    const preservedPlayers = [...this.players.values()].map((player): HostPlayer => ({
      ...player,
      online: false,
      peer: null,
      rollTimes: [],
      restTimes: [],
      processedRollRequestIds: new Set(player.processedRollRequestIds),
    }));
    const preservedRestState = this.restAuthority.exportState();
    if (options.preserveSessionState) {
      this.recoveredState = true;
    } else {
      this.players.clear();
      this.restAuthority.clearActiveState();
      this.recoveredState = false;
      this.recoveredFromDisk = false;
    }
    try {
      await this.persistNow();
    } catch (error) {
      if (!options.preserveSessionState) {
        // The disk still contains the previous resumable snapshot. Keep equivalent
        // in-memory state so the GM can retry or restart without silently losing it.
        this.players.clear();
        for (const player of preservedPlayers) this.players.set(player.playerId, player);
        this.restAuthority.restoreState(preservedRestState);
        this.recoveredState = true;
        this.recoveredFromDisk = false;
      }
      this.emit({ type: 'stopped' });
      throw error;
    }
    this.emit({ type: 'stopped' });
  }

  getRollLog(): SharedRollLogEntry[] {
    return this.rollLog.list();
  }

  getRestLog(): SharedRestLogEntry[] {
    return this.restAuthority.getLog();
  }

  /** Read-only summaries for the GM recovery panel; never returns prepared character patches. */
  getPendingRestOperations(): Array<PendingRestOperationSummary & { sourcePlayerName: string; sourceOnline: boolean; targetPlayerName: string | null; targetOnline: boolean | null }> {
    return this.restAuthority.listPendingOperations().map((operation) => {
      const source = this.players.get(operation.sourcePlayerId);
      const target = operation.targetPlayerId ? this.players.get(operation.targetPlayerId) : null;
      return {
        ...operation,
        sourcePlayerName: source?.displayName ?? 'Disconnected player',
        sourceOnline: Boolean(source?.online && source.peer && !source.peer.closed),
        targetPlayerName: operation.targetPlayerId ? (target?.displayName ?? 'Disconnected player') : null,
        targetOnline: operation.targetPlayerId ? Boolean(target?.online && target.peer && !target.peer.closed) : null,
      };
    });
  }

  /** Re-sends already prepared Rest patches to connected owners; calculations are never rerun. */
  retryPendingRestDeliveries(): { sent: number; waiting: number; blocked: number } {
    if (!this.running || this.stopping) throw new Error('The GM host must be running to retry pending Rest deliveries.');
    let sent = 0;
    let waiting = 0;
    let blocked = 0;
    for (const player of this.players.values()) {
      const regular = this.restAuthority.pendingForPlayer(player.playerId);
      const coordinated = this.restAuthority.pendingForOthersDeliveries(player.playerId);
      const total = regular.length + coordinated.length;
      if (total === 0) continue;
      if (!player.online || !player.peer || player.peer.closed) {
        waiting += total;
        continue;
      }
      for (const prepared of regular) {
        const delivered = player.peer.sendJson(envelope('rest.prepared', { prepared }));
        if (delivered) sent += 1; else waiting += 1;
      }
      for (const delivery of coordinated) {
        const message = envelope('rest.for-others.prepared', { delivery });
        if (Buffer.byteLength(JSON.stringify(message), 'utf8') > 14 * 1024) {
          player.peer.sendJson(envelope('request.rejected', {
            requestId: delivery.prepared.requestId,
            code: 'for-others-patch-too-large',
            reason: 'The prepared recipient patch is too large to transmit. Reduce the number of affected Resources or Counters.',
          }));
          blocked += 1;
          continue;
        }
        const delivered = player.peer.sendJson(message);
        if (delivered) sent += 1; else waiting += 1;
      }
    }
    return { sent, waiting, blocked };
  }

  getRestStateProposals(): RestStateApprovalProposal[] {
    return this.restAuthority.listStateProposals();
  }

  getRestCharacterDirectory(): Array<RestCharacterDirectoryEntry & { playerName: string }> {
    return this.restAuthority.getCharacterDirectory().map((entry) => ({
      ...entry,
      playerName: this.players.get(entry.ownerPlayerId)?.displayName ?? 'Disconnected player',
    }));
  }

  getForOthersGrants(): ForOthersGrant[] {
    return this.restAuthority.listForOthersGrants();
  }

  async setForOthersPermission(sourcePlayerId: string, sourceCharacterId: string, targetCharacterId: string, enabled: boolean): Promise<void> {
    const before = this.restAuthority.exportState();
    this.restAuthority.setForOthersGrant(sourcePlayerId, sourceCharacterId, targetCharacterId, enabled);
    try { await this.persistNow(); }
    catch (error) { this.restAuthority.restoreState(before); throw error; }
    this.emit({ type: 'for-others-permissions-changed' });
  }

  async approveRestStateProposal(proposalId: string): Promise<boolean> {
    const proposal = this.restAuthority.listStateProposals().find((item) => item.proposalId === proposalId);
    if (!proposal) return false;
    const before = this.restAuthority.exportState();
    const profile = this.restAuthority.approveStateProposal(proposalId);
    try { await this.persistNow(); }
    catch (error) { this.restAuthority.restoreState(before); throw error; }
    const owner = this.players.get(proposal.ownerPlayerId);
    if (owner?.online) owner.peer?.sendJson(envelope('rest.state.approved', {
      characterId: profile.characterId,
      revision: profile.snapshot.revision,
      templateId: profile.templateId,
      templateFingerprint: profile.templateFingerprint,
    }));
    if (owner?.online && owner.peer) this.sendApprovedRestCharacterIds(owner.peer, proposal.ownerPlayerId);
    this.emit({ type: 'rest-state-approved', proposalId });
    return true;
  }

  async rejectRestStateProposal(proposalId: string, reason = 'The GM did not approve the initial Rest state.'): Promise<boolean> {
    const proposal = this.restAuthority.listStateProposals().find((item) => item.proposalId === proposalId);
    if (!proposal) return false;
    const before = this.restAuthority.exportState();
    this.restAuthority.rejectStateProposal(proposalId);
    try { await this.persistNow(); }
    catch (error) { this.restAuthority.restoreState(before); throw error; }
    const owner = this.players.get(proposal.ownerPlayerId);
    if (owner?.online) owner.peer?.sendJson(envelope('rest.state.rejected', {
      characterId: proposal.profile.characterId,
      reason: reason.slice(0, 200),
    }));
    if (owner?.online && owner.peer) this.sendApprovedRestCharacterIds(owner.peer, proposal.ownerPlayerId);
    this.emit({ type: 'rest-state-rejected', proposalId });
    return true;
  }

  getSnapshot(): LocalSessionSnapshot {
    return {
      running: this.running,
      sessionId: this.sessionId,
      sessionCode: this.sessionCode,
      port: this.listenPort,
      bindAddress: this.bindAddress,
      addresses: getLanAddresses(),
      pending: [...this.pending.values()].map(({ requestId, displayName, remoteAddress, requestedAt }) => ({ requestId, displayName, remoteAddress, requestedAt })),
      players: [...this.players.values()].map(({ playerId, displayName, online, connectedAt, lastSeenAt, campaignRosterId }) => ({ playerId, displayName, online, connectedAt, lastSeenAt, ...(campaignRosterId ? { campaignRosterId } : {}) })),
      maxPlayers: this.maxPlayers,
      recoveredFromDisk: this.recoveredFromDisk,
      persistenceError: this.persistenceError,
      tlsFingerprint: this.tlsIdentity?.fingerprint ?? null,
      tlsIdentityPersistent: this.tlsIdentityPersistent,
    };
  }

  /** Attach an authenticated non-TCP transport (for example Supabase Realtime) to the same authoritative protocol. */
  attachExternalPeer(peer: SessionPeer, remoteAddress = 'external'): void {
    if (!this.running || this.stopping) {
      peer.close(1001, 'GM host is not accepting connections');
      return;
    }
    if (peer.closed || this.peers.size >= MAX_OPEN_PEERS) {
      peer.close(1008, 'Host connection capacity reached');
      return;
    }
    this.peers.add(peer);
    this.firstMessageTimers.set(peer, setTimeout(() => peer.close(1008, 'First message timeout'), FIRST_MESSAGE_TIMEOUT_MS));
    peer.onMessage((raw) => this.handleMessage(peer, raw, remoteAddress.slice(0, 120)));
    peer.onClose(() => this.handlePeerClose(peer));
  }

  async approveJoin(requestId: string): Promise<boolean> {
    const pending = this.pending.get(requestId);
    if (!pending || !this.running || pending.peer.closed) return false;
    const playerId = pending.playerId ?? randomUUID();
    const existing = this.players.get(playerId);
    if (this.players.size >= this.maxPlayers && !existing) {
      this.rejectJoin(requestId, 'The session is full.');
      return false;
    }
    clearTimeout(pending.timeout);
    this.pending.delete(requestId);

    const resumeToken = randomBytes(32).toString('base64url');
    const now = Date.now();
    if (existing) {
      // Campaign-code admission reuses the stable host player record when available.
      // The persisted campaign approval marker decides whether the sheet needs first review.
      const previous = {
        displayName: existing.displayName,
        lastSeenAt: existing.lastSeenAt,
        tokenHash: existing.tokenHash,
        peer: existing.peer,
        online: existing.online,
        campaignRosterId: existing.campaignRosterId,
      };
      const needsFirstCampaignSheetReview = pending.campaignRosterId !== undefined && pending.campaignFirstEntry === true;
      const previousVerified = needsFirstCampaignSheetReview ? this.verifiedCharacters.exportState() : null;
      const previousRest = needsFirstCampaignSheetReview ? this.restAuthority.exportState() : null;
      existing.displayName = pending.displayName;
      existing.lastSeenAt = now;
      existing.tokenHash = hashToken(resumeToken);
      if (pending.campaignRosterId) existing.campaignRosterId = pending.campaignRosterId;
      if (needsFirstCampaignSheetReview) {
        // Old approvals may belong to an ordinary session or another campaign.
        // A roster member must submit a fresh sheet once; approved campaign returns keep it.
        this.verifiedCharacters.removePlayer(existing.playerId);
        this.restAuthority.requireFreshApprovalForPlayer(existing.playerId);
      }
      try {
        // Persist the rotated hash before revealing the new resume token.
        await this.persistNow();
      } catch (error) {
        existing.displayName = previous.displayName;
        existing.lastSeenAt = previous.lastSeenAt;
        existing.tokenHash = previous.tokenHash;
        existing.peer = previous.peer;
        existing.online = previous.online;
        existing.campaignRosterId = previous.campaignRosterId;
        if (previousVerified) this.verifiedCharacters.restoreState(previousVerified);
        if (previousRest) this.restAuthority.restoreState(previousRest);
        pending.peer.sendJson(envelope('session.rejected', {
          requestId: pending.requestId,
          reason: `The GM host could not save this campaign re-entry. Ask the GM to fix host storage and try again. ${error instanceof Error ? error.message.slice(0, 120) : ''}`,
        }));
        pending.peer.close(1011, 'Host could not persist campaign re-entry');
        return false;
      }
      if (pending.peer.closed || !this.running) {
        existing.displayName = previous.displayName;
        existing.lastSeenAt = previous.lastSeenAt;
        existing.tokenHash = previous.tokenHash;
        existing.peer = previous.peer;
        existing.online = previous.online;
        existing.campaignRosterId = previous.campaignRosterId;
        if (previousVerified) this.verifiedCharacters.restoreState(previousVerified);
        if (previousRest) this.restAuthority.restoreState(previousRest);
        await this.persistNow();
        return false;
      }
      const previousPeer = existing.peer;
      existing.peer = pending.peer;
      existing.online = true;
      if (previousPeer && previousPeer !== pending.peer && !previousPeer.closed) {
        previousPeer.close(4001, 'This campaign player reconnected with their campaign code.');
      }
      this.peers.add(pending.peer);
      pending.peer.onClose(() => this.handlePeerClose(pending.peer));
      pending.peer.sendJson(envelope('session.approved', { requestId, playerId, resumeToken, role: 'player', campaignRosterMember: Boolean(existing.campaignRosterId), campaignRequiresCharacterApproval: campaignSheetApprovalRequired({ isCampaignMember: Boolean(existing.campaignRosterId), isFirstCampaignEntry: needsFirstCampaignSheetReview, approvedProfileCount: this.verifiedCharacters.listApproved(existing.playerId).length }), availableTemplates: this.getAvailableSessionTemplateDescriptors() }));
      this.sendApprovedRestCharacterIds(pending.peer, existing.playerId);
      this.sendRollHistory(pending.peer, existing.playerId);
      this.sendRestHistory(pending.peer);
      this.sendVerifiedCharacterProfiles(pending.peer, existing.playerId);
      for (const prepared of this.restAuthority.pendingForPlayer(existing.playerId)) pending.peer.sendJson(envelope('rest.prepared', { prepared }));
      this.sendPendingForOthers(existing.playerId);
      this.broadcast(envelope('player.connected', { playerId, displayName: existing.displayName }));
      this.emit({ type: 'player-connected', player: this.toPlayerSnapshot(existing) });
      return true;
    }

    const previousVerified = this.verifiedCharacters.exportState();
    const previousRest = this.restAuthority.exportState();
    if (pending.campaignRosterId && pending.campaignFirstEntry) {
      // A first campaign entry always requires an explicit sheet review, even when
      // the player had an approved profile from a non-campaign session. A returning
      // roster member keeps the campaign approval persisted on the roster entry.
      this.verifiedCharacters.removePlayer(playerId);
      this.restAuthority.requireFreshApprovalForPlayer(playerId);
    }
    const player: HostPlayer = {
      playerId,
      displayName: pending.displayName,
      online: false,
      connectedAt: now,
      lastSeenAt: now,
      tokenHash: hashToken(resumeToken),
      peer: null,
      rollTimes: [],
      processedRollRequestIds: new Set(),
      restTimes: [],
      ...(pending.campaignRosterId ? { campaignRosterId: pending.campaignRosterId } : {}),
    };
    this.players.set(playerId, player);
    try {
      // Persist the token hash and fresh campaign review requirement before revealing
      // the raw resume token to the player.
      await this.persistNow();
    } catch (error) {
      this.players.delete(playerId);
      this.verifiedCharacters.restoreState(previousVerified);
      this.restAuthority.restoreState(previousRest);
      pending.peer.sendJson(envelope('session.rejected', {
        requestId: pending.requestId,
        reason: `The GM host could not save this admission. Ask the GM to fix host storage and approve again. ${error instanceof Error ? error.message.slice(0, 120) : ''}`,
      }));
      pending.peer.close(1011, 'Host could not persist player admission');
      return false;
    }
    if (pending.peer.closed || !this.running) {
      this.players.delete(playerId);
      this.verifiedCharacters.restoreState(previousVerified);
      this.restAuthority.restoreState(previousRest);
      await this.persistNow();
      return false;
    }
    player.online = true;
    player.peer = pending.peer;
    this.peers.add(pending.peer);
    pending.peer.onClose(() => this.handlePeerClose(pending.peer));
    pending.peer.sendJson(envelope('session.approved', { requestId, playerId, resumeToken, role: 'player', campaignRosterMember: Boolean(player.campaignRosterId), campaignRequiresCharacterApproval: campaignSheetApprovalRequired({ isCampaignMember: Boolean(player.campaignRosterId), isFirstCampaignEntry: pending.campaignFirstEntry === true, approvedProfileCount: this.verifiedCharacters.listApproved(player.playerId).length }), availableTemplates: this.getAvailableSessionTemplateDescriptors() }));
    this.sendApprovedRestCharacterIds(pending.peer, player.playerId);
    this.sendRollHistory(pending.peer, player.playerId);
    this.sendRestHistory(pending.peer);
    this.sendVerifiedCharacterProfiles(pending.peer, player.playerId);
    for (const prepared of this.restAuthority.pendingForPlayer(player.playerId)) pending.peer.sendJson(envelope('rest.prepared', { prepared }));
    this.sendPendingForOthers(player.playerId);
    this.broadcast(envelope('player.connected', { playerId, displayName: player.displayName }));
    this.emit({ type: 'player-connected', player: this.toPlayerSnapshot(player) });
    return true;
  }

  async removePlayer(playerId: string): Promise<boolean> {
    const player = this.players.get(playerId);
    if (!player) return false;
    const peer = player.peer;
    const restStateBefore = this.restAuthority.exportState();
    const verifiedStateBefore = this.verifiedCharacters.exportState();
    const offlinePlayer: HostPlayer = {
      ...player,
      online: false,
      peer: null,
      rollTimes: [],
      restTimes: [],
      processedRollRequestIds: new Set(player.processedRollRequestIds),
    };
    player.peer = null;
    player.online = false;
    this.players.delete(playerId);
    this.campaignReturnAttemptTimes.delete(playerId);
    this.restAuthority.removePlayer(playerId);
    this.verifiedCharacters.removePlayer(playerId);
    peer?.close(1008, 'Removed by the GM');
    try {
      await this.persistNow();
    } catch (error) {
      // Do not claim a durable revocation if the storage write failed. Restore the offline
      // identity and pending Rest state so the UI can show the error and the GM can retry.
      this.players.set(playerId, offlinePlayer);
      this.restAuthority.restoreState(restStateBefore);
      this.verifiedCharacters.restoreState(verifiedStateBefore);
      throw error;
    }
    this.profileProposalTimes.delete(playerId);
    this.broadcast(envelope('player.removed', { playerId }));
    return true;
  }

  rejectJoin(requestId: string, reason = 'The GM rejected this connection.'): boolean {
    const pending = this.pending.get(requestId);
    if (!pending) return false;
    clearTimeout(pending.timeout);
    this.pending.delete(requestId);
    pending.peer.sendJson(envelope('session.rejected', { requestId, reason: reason.slice(0, 200) }));
    pending.peer.close(1008, 'Connection rejected');
    this.emit({ type: 'join-expired', requestId, displayName: pending.displayName });
    return true;
  }

  private handleHttp(request: IncomingMessage, response: ServerResponse): void {
    const path = (request.url ?? '/').split('?', 1)[0];
    if (request.method === 'GET' && path === '/health') {
      jsonResponse(response, 200, { service: 'dice-roll-together', protocol: PROTOCOL_VERSION, status: this.running ? 'ready' : 'stopped' });
      return;
    }
    if (request.method === 'GET' && path === '/') {
      jsonResponse(response, 200, { service: 'Dice Roll Together for Statblock Forge', protocol: PROTOCOL_VERSION, websocketPath: '/ws' });
      return;
    }
    jsonResponse(response, 404, { error: 'Not found' });
  }

  private handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (this.stopping || !this.running || (request.url ?? '').split('?', 1)[0] !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (this.peers.size >= MAX_OPEN_PEERS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!isAllowedOrigin(request.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const upgrade = request.headers.upgrade?.toLowerCase();
    const connection = request.headers.connection?.toLowerCase().split(/\s*,\s*/);
    const key = request.headers['sec-websocket-key'];
    const version = request.headers['sec-websocket-version'];
    if (upgrade !== 'websocket' || !connection?.includes('upgrade') || version !== '13' || typeof key !== 'string') {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    let decodedKey: Buffer;
    try { decodedKey = Buffer.from(key, 'base64'); } catch { decodedKey = Buffer.alloc(0); }
    if (decodedKey.length !== 16) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = createHash('sha1').update(key + WEBSOCKET_GUID).digest('base64');
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n'));

    const peer = new WebSocketPeer(socket);
    this.peers.add(peer);
    this.firstMessageTimers.set(peer, setTimeout(() => peer.close(1008, 'First message timeout'), FIRST_MESSAGE_TIMEOUT_MS));
    peer.onMessage((raw) => this.handleMessage(peer, raw, request.socket.remoteAddress ?? 'unknown'));
    peer.onClose(() => this.handlePeerClose(peer));
    if (head.length > 0) {
      // The HTTP parser may already have consumed the first WebSocket frame.
      peer.acceptInitialData(head);
    }
  }

  private handleMessage(peer: SessionPeer, raw: string, remoteAddress: string): void {
    const now = Date.now();
    const timestamps = (this.messageTimes.get(peer) ?? []).filter((timestamp) => now - timestamp < MESSAGE_WINDOW_MS);
    timestamps.push(now);
    this.messageTimes.set(peer, timestamps);
    if (timestamps.length > MESSAGE_LIMIT_PER_WINDOW) {
      peer.close(1008, 'Message rate limit exceeded');
      return;
    }

    let value: unknown;
    try { value = JSON.parse(raw); } catch {
      peer.sendJson(envelope('request.rejected', { requestId: '', reason: 'Message must be valid JSON.' }));
      return;
    }
    if (!isProtocolInput(value)) {
      peer.sendJson(envelope('request.rejected', { requestId: '', reason: 'Unsupported protocol envelope.' }));
      return;
    }

    if (value.type === 'session.join') {
      void this.handleJoin(peer, value.messageId, value.payload, remoteAddress);
      return;
    }
    if (value.type === 'session.resume') {
      void this.handleResume(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'dice.pool.request') {
      void this.handleDicePoolRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'template.dice-set.request') {
      this.handleTemplateDiceSetRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'template.package.request') {
      void this.handleTemplatePackageRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'campaign.return.request') {
      void this.handleCampaignReturnRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'dice.field.roll') {
      void this.handleVerifiedDiceFieldRoll(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'character.profile.challenge.request') {
      this.handleCharacterProfileChallengeRequest(peer, value.messageId);
      return;
    }
    if (value.type === 'character.profile.propose') {
      void this.handleCharacterProfilePropose(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'rest.profile.sync') {
      void this.handleRestProfileSync(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'rest.for-others.targets.request') {
      this.handleForOthersTargetsRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'rest.request') {
      void this.handleRestRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'rest.commit.ack') {
      void this.handleRestCommitAck(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === 'rest.for-others.commit.ack') {
      void this.handleForOthersCommitAck(peer, value.messageId, value.payload);
      return;
    }
    peer.sendJson(envelope('request.rejected', { requestId: value.messageId, reason: 'This request type is not enabled by this server version.' }));
  }

  private async handleCampaignReturnRequest(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((item) => item.peer === peer);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'Join and receive GM approval before redeeming a campaign return code.' }));
      return;
    }
    const now = Date.now();
    const attempts = (this.campaignReturnAttemptTimes.get(player.playerId) ?? []).filter((timestamp) => now - timestamp < 60_000);
    if (attempts.length >= 5) {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'Too many campaign return-code attempts. Try again in one minute.' }));
      return;
    }
    attempts.push(now);
    this.campaignReturnAttemptTimes.set(player.playerId, attempts);
    const code = typeof payload.code === 'string' ? payload.code : '';
    if (!this.campaignReturnCodeHandler || code.length > 32) {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'Campaign return codes are not available in this session.' }));
      return;
    }

    const previousRosterId = player.campaignRosterId;
    const previousVerified = this.verifiedCharacters.exportState();
    const previousRest = this.restAuthority.exportState();
    try {
      const result = await this.campaignReturnCodeHandler(player.playerId, player.displayName, code);
      if (!/^[0-9a-f-]{36}$/i.test(result.campaignPlayerId)) {
        throw new Error('The campaign roster identity is invalid. Ask the GM to generate a fresh entry code.');
      }
      const firstCampaignEntry = result.firstCampaignEntry === true;
      if (firstCampaignEntry) {
        // First entry requires a campaign-specific review; later returns preserve the
        // profile already approved for this campaign roster member.
        this.verifiedCharacters.removePlayer(player.playerId);
        this.restAuthority.requireFreshApprovalForPlayer(player.playerId);
      }
      player.campaignRosterId = result.campaignPlayerId;
      try {
        await this.persistNow();
      } catch (error) {
        if (previousRosterId) player.campaignRosterId = previousRosterId;
        else delete player.campaignRosterId;
        this.verifiedCharacters.restoreState(previousVerified);
        this.restAuthority.restoreState(previousRest);
        throw error;
      }

      const campaignRequiresCharacterApproval = campaignSheetApprovalRequired({ isCampaignMember: true, isFirstCampaignEntry: firstCampaignEntry, approvedProfileCount: this.verifiedCharacters.listApproved(player.playerId).length });
      const { firstCampaignEntry: _firstCampaignEntry, ...publicResult } = result;
      peer.sendJson(envelope('campaign.return.accepted', {
        requestId,
        ...publicResult,
        campaignRosterMember: true,
        campaignRequiresCharacterApproval,
      }));
      this.sendApprovedRestCharacterIds(peer, player.playerId);
      this.sendVerifiedCharacterProfiles(peer, player.playerId);
      if (previousRosterId !== result.campaignPlayerId) this.emit({ type: 'player-connected', player: this.toPlayerSnapshot(player) });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'The campaign return code could not be redeemed.';
      peer.sendJson(envelope('request.rejected', { requestId, reason: reason.slice(0, 240) }));
    }
  }

  private async handleJoin(peer: SessionPeer, clientMessageId: string, payload: Record<string, unknown>, remoteAddress: string): Promise<void> {
    const now = Date.now();
    this.joinAttemptTimes = this.joinAttemptTimes.filter((timestamp) => now - timestamp < 60_000);
    this.joinAttemptTimes.push(now);
    if (this.joinAttemptTimes.length > GLOBAL_JOIN_LIMIT_PER_MINUTE) {
      peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'The host is temporarily limiting new join attempts. Try again in one minute.' }));
      peer.close(1008, 'Join rate limited');
      return;
    }
    const code = typeof payload.sessionCode === 'string' ? payload.sessionCode.replace(/\s+/g, '').toUpperCase() : '';
    let displayName = cleanDisplayName(payload.displayName);
    const campaignReturnCode = typeof payload.campaignReturnCode === 'string'
      ? payload.campaignReturnCode.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
    if (!this.sessionCode || !equalSecret(code, this.sessionCode)) {
      peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'Invalid session code.' }));
      peer.close(1008, 'Invalid session code');
      return;
    }
    if ([...this.pending.values()].some((item) => item.peer === peer) || [...this.players.values()].some((item) => item.peer === peer)) {
      peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'This connection already submitted a join request.' }));
      return;
    }

    // A campaign code is a complete admission credential, not a post-join
    // identity claim. It is checked before a session player is created, and a
    // valid code automatically admits the GM-rostered player using the same
    // campaign roster slot. Ordinary joins still require the GM's approval.
    let campaignPlayerId: string | undefined;
    let campaignRosterId: string | undefined;
    let claimCampaignFirstEntry = false;
    if (campaignReturnCode) {
      if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(campaignReturnCode) || !this.campaignReturnCodeHandler) {
        peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'This campaign entry code is invalid or unavailable. Ask the GM to generate a fresh code.' }));
        peer.close(1008, 'Invalid campaign entry code');
        return;
      }
      const attempts = (this.campaignReturnAttemptTimes.get(remoteAddress) ?? []).filter((timestamp) => now - timestamp < 60_000);
      if (attempts.length >= 5) {
        peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'Too many campaign entry-code attempts. Try again in one minute.' }));
        peer.close(1008, 'Campaign entry rate limited');
        return;
      }
      attempts.push(now);
      this.campaignReturnAttemptTimes.set(remoteAddress, attempts);
      const reservedPlayerId = randomUUID();
      try {
        const claim = await this.campaignReturnCodeHandler(reservedPlayerId, displayName ?? '', campaignReturnCode);
        displayName = cleanDisplayName(claim.playerName);
        if (!displayName) throw new Error('The campaign roster entry has an invalid player name.');
        if (!/^[0-9a-f-]{36}$/i.test(claim.campaignPlayerId)) throw new Error('The campaign roster identity is invalid. Ask the GM to regenerate the entry code.');
        campaignRosterId = claim.campaignPlayerId;
        claimCampaignFirstEntry = claim.firstCampaignEntry === true;
        // Reuse the previous host player ID across sessions. If the old player record
        // is still present, approveJoin reconnects to it and preserves its state;
        // on a fresh session, a clean record is created with the same stable ID.
        campaignPlayerId = claim.previousPlayerId && /^[0-9a-f-]{36}$/i.test(claim.previousPlayerId)
          ? claim.previousPlayerId : reservedPlayerId;
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'The campaign entry code could not be verified.';
        peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: reason.slice(0, 240) }));
        peer.close(1008, 'Campaign entry code rejected');
        return;
      }
    } else if (!displayName) {
      peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'Enter a valid display name or use a GM-issued campaign entry code.' }));
      peer.close(1008, 'Invalid display name');
      return;
    }

    if (peer.closed || !this.running) return;
    if (this.pending.size + this.players.size >= this.maxPlayers
      && !(campaignPlayerId && this.players.has(campaignPlayerId))) {
      peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'The session is full.' }));
      peer.close(1008, 'Session full');
      return;
    }
    if (campaignRosterId && this.campaignRosterJoinLocks.has(campaignRosterId)) {
      peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'This campaign player is already joining. Wait a moment and try again.' }));
      peer.close(1008, 'Campaign player join already pending');
      return;
    }
    if (campaignRosterId) this.campaignRosterJoinLocks.add(campaignRosterId);
    const firstMessageTimer = this.firstMessageTimers.get(peer);
    if (firstMessageTimer) clearTimeout(firstMessageTimer);
    this.firstMessageTimers.delete(peer);
    const requestId = randomUUID();
    const request: PendingJoin = {
      requestId,
      displayName: displayName!,
      remoteAddress: remoteAddress.slice(0, 80),
      requestedAt: Date.now(),
      peer,
      ...(campaignPlayerId ? { playerId: campaignPlayerId } : {}),
      ...(campaignRosterId ? { campaignRosterId, campaignFirstEntry: claimCampaignFirstEntry } : {}),
      timeout: setTimeout(() => {
        if (!this.pending.has(requestId)) return;
        this.pending.delete(requestId);
        peer.sendJson(envelope('session.rejected', { requestId, reason: 'The request expired. Ask the GM to approve a new connection.' }));
        peer.close(1008, 'Join request expired');
        this.emit({ type: 'join-expired', requestId, displayName: request.displayName });
      }, this.joinTimeoutMs),
    };
    this.pending.set(requestId, request);
    peer.sendJson(envelope('session.pending', { requestId }));
    if (campaignPlayerId) {
      // The GM explicitly generated this per-player code, so no second manual
      // admission click is needed. Supabase's peer adapter sees pending ->
      // approved and promotes the authenticated room membership as usual.
      try { await this.approveJoin(requestId); }
      finally { if (campaignRosterId) this.campaignRosterJoinLocks.delete(campaignRosterId); }
      return;
    }
    this.emit({ type: 'join-request', request: { requestId, displayName: request.displayName, remoteAddress: request.remoteAddress, requestedAt: request.requestedAt } });
  }

  private async handleResume(peer: SessionPeer, clientMessageId: string, payload: Record<string, unknown>): Promise<void> {
    const token = typeof payload.resumeToken === 'string' ? payload.resumeToken : '';
    if (token.length < 32 || token.length > 256) {
      peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'Invalid resume token.' }));
      peer.close(1008, 'Invalid resume token');
      return;
    }
    const tokenHash = hashToken(token);
    const player = [...this.players.values()].find((candidate) => equalSecret(candidate.tokenHash, tokenHash));
    if (!player) {
      peer.sendJson(envelope('session.rejected', { requestId: clientMessageId, reason: 'This resume token is no longer valid.' }));
      peer.close(1008, 'Invalid resume token');
      return;
    }
    if (player.peer && player.peer !== peer) player.peer.close(4001, 'Connection resumed elsewhere');
    const firstMessageTimer = this.firstMessageTimers.get(peer);
    if (firstMessageTimer) clearTimeout(firstMessageTimer);
    this.firstMessageTimers.delete(peer);
    const previousTokenHash = player.tokenHash;
    const rotatedToken = randomBytes(32).toString('base64url');
    player.tokenHash = hashToken(rotatedToken);
    player.peer = peer;
    player.online = false;
    player.lastSeenAt = Date.now();
    try {
      // Persist token rotation before sending the replacement token to the client.
      await this.persistNow();
    } catch (error) {
      player.tokenHash = previousTokenHash;
      player.peer = null;
      player.online = false;
      peer.sendJson(envelope('session.rejected', {
        requestId: clientMessageId,
        reason: `The GM host could not save reconnection state. Retry after host storage is available. ${error instanceof Error ? error.message.slice(0, 120) : ''}`,
      }));
      peer.close(1011, 'Host could not persist reconnection');
      return;
    }
    if (peer.closed || !this.running) {
      // The client never received the rotated secret. Keep the prior hash so a later
      // reconnect can still prove ownership of this player identity.
      player.tokenHash = previousTokenHash;
      player.peer = null;
      player.online = false;
      await this.persistNow();
      return;
    }
    player.online = true;
    this.peers.add(peer);
    peer.onClose(() => this.handlePeerClose(peer));
    peer.sendJson(envelope('session.approved', { requestId: clientMessageId, playerId: player.playerId, resumeToken: rotatedToken, role: 'player', campaignRosterMember: Boolean(player.campaignRosterId), campaignRequiresCharacterApproval: Boolean(player.campaignRosterId && this.verifiedCharacters.listApproved(player.playerId).length === 0), availableTemplates: this.getAvailableSessionTemplateDescriptors() }));
    this.sendApprovedRestCharacterIds(peer, player.playerId);
    this.sendRollHistory(peer, player.playerId);
    this.sendRestHistory(peer);
    this.sendVerifiedCharacterProfiles(peer, player.playerId);
    for (const prepared of this.restAuthority.pendingForPlayer(player.playerId)) peer.sendJson(envelope('rest.prepared', { prepared }));
    this.sendPendingForOthers(player.playerId);
    this.broadcast(envelope('player.connected', { playerId: player.playerId, displayName: player.displayName }));
    this.emit({ type: 'player-connected', player: this.toPlayerSnapshot(player) });
  }

  getCharacterProfileProposals() {
    return this.verifiedCharacters.listProposals();
  }

  getApprovedCharacterProfiles(playerId?: string) {
    return this.verifiedCharacters.listApproved(playerId);
  }

  getTrustedTemplateContracts(): ForgeTemplateRollContract[] {
    return this.verifiedCharacters.listTrustedTemplates();
  }

  async syncTrustedTemplateContracts(contracts: ForgeTemplateRollContract[]): Promise<{ added: number; updated: number; removed: number; revokedProfiles: number; removedRestProfiles: number }> {
    const previousVerified = this.verifiedCharacters.exportState();
    const previousRest = this.restAuthority.exportState();
    try {
      const result = this.verifiedCharacters.syncTrustedTemplates(contracts);
      const restFingerprints = new Map(contracts.map((contract) => [contract.templateId, contract.restFingerprint]));
      const executionFingerprints = new Map(contracts.map((contract) => [contract.templateId, contract.fingerprint]));
      const removedRestProfiles = this.restAuthority.pruneProfilesAgainstTemplates(restFingerprints, executionFingerprints);
      await this.persistNow();
      this.broadcast(envelope('template.catalog.updated', { templates: this.getAvailableSessionTemplateDescriptors() }));
      return { ...result, removedRestProfiles };
    } catch (error) {
      this.verifiedCharacters.restoreState(previousVerified);
      this.restAuthority.restoreState(previousRest);
      throw error;
    }
  }



  async approveCharacterProfile(proposalId: string, authoritativeValues: Record<string, number> = {}): Promise<boolean> {
    const before = this.verifiedCharacters.exportState();
    const approved = this.verifiedCharacters.approve(proposalId, authoritativeValues);
    const owner = this.players.get(approved.ownerPlayerId);
    try {
      await this.persistNow();
      if (owner?.campaignRosterId && this.campaignCharacterApprovalHandler) {
        await this.campaignCharacterApprovalHandler(owner.campaignRosterId);
      }
    } catch (error) {
      this.verifiedCharacters.restoreState(before);
      try { await this.persistNow(); } catch { /* Keep the original failure as the visible cause. */ }
      throw error;
    }
    if (owner?.online) owner.peer?.sendJson(envelope('character.profile.approved', { profile: toPublicApprovedCharacterProfile(approved) }));
    this.emit({ type: 'character-profile-approved', profileId: approved.profileId });
    return true;
  }

  async rejectCharacterProfile(proposalId: string, reason = 'The GM did not approve this character profile.'): Promise<boolean> {
    const proposal = this.verifiedCharacters.getProposal(proposalId);
    if (!proposal) return false;
    const before = this.verifiedCharacters.exportState();
    this.verifiedCharacters.reject(proposalId);
    try { await this.persistNow(); }
    catch (error) { this.verifiedCharacters.restoreState(before); throw error; }
    const owner = this.players.get(proposal.ownerPlayerId);
    if (owner?.online) owner.peer?.sendJson(envelope('character.profile.rejected', {
      proposalId, characterId: proposal.profile.characterId, reason: reason.slice(0, 200),
    }));
    this.emit({ type: 'character-profile-rejected', proposalId });
    return true;
  }

  async revokeCharacterProfile(playerId: string, characterId: string): Promise<boolean> {
    const before = this.verifiedCharacters.exportState();
    const changed = this.verifiedCharacters.revoke(playerId, characterId);
    if (!changed) return false;
    try { await this.persistNow(); }
    catch (error) { this.verifiedCharacters.restoreState(before); throw error; }
    const player = this.players.get(playerId);
    if (player?.online) player.peer?.sendJson(envelope('character.profile.rejected', {
      proposalId: '', characterId, reason: 'The GM revoked this character verification.',
    }));
    return true;
  }

  private handleCharacterProfileChallengeRequest(peer: SessionPeer, requestId: string): void {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'profile-challenge-rejected', reason: 'You must be an approved, connected player to request a character-verification challenge.' }));
      return;
    }
    const now = Date.now();
    const recent = (this.profileChallengeTimes.get(player.playerId) ?? []).filter((timestamp) => now - timestamp < 60_000);
    if (recent.length >= 6) {
      this.profileChallengeTimes.set(player.playerId, recent);
      peer.sendJson(envelope('request.rejected', { requestId, code: 'profile-challenge-rate-limited', reason: 'Character-verification challenge requests are temporarily rate limited.' }));
      return;
    }
    recent.push(now);
    this.profileChallengeTimes.set(player.playerId, recent);
    try {
      const challenge = this.verifiedCharacters.issueChallenge(player.playerId);
      peer.sendJson(envelope('character.profile.challenge', { requestId, challenge }));
    } catch (error) {
      peer.sendJson(envelope('request.rejected', {
        requestId, code: 'profile-challenge-rejected',
        reason: error instanceof Error ? error.message.slice(0, 200) : 'The host could not issue a verification challenge.',
      }));
    }
  }

  private async handleCharacterProfilePropose(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'profile-proposal-rejected', reason: 'You must be an approved, connected player to submit a character profile.' }));
      return;
    }
    const now = Date.now();
    const recent = (this.profileProposalTimes.get(player.playerId) ?? [])
      .filter((timestamp) => now - timestamp < PROFILE_PROPOSAL_WINDOW_MS);
    if (recent.length >= PROFILE_PROPOSAL_LIMIT_PER_WINDOW) {
      this.profileProposalTimes.set(player.playerId, recent);
      peer.sendJson(envelope('request.rejected', {
        requestId, code: 'profile-proposal-rate-limited',
        reason: 'Character verification requests are limited to three per minute. Wait before submitting another profile.',
      }));
      return;
    }
    recent.push(now);
    this.profileProposalTimes.set(player.playerId, recent);

    const previous = this.verifiedCharacters.exportState();
    try {
      const proposal = this.verifiedCharacters.propose(player.playerId, player.displayName, payload.profile as CharacterVerificationProposalInput);
      await this.persistNow();
      peer.sendJson(envelope('character.profile.pending', {
        requestId, proposalId: proposal.proposalId, characterId: proposal.profile.characterId,
        characterName: proposal.profile.characterName, fieldCount: proposal.hostFields.length,
      }));
      this.emit({ type: 'character-profile-proposed', proposalId: proposal.proposalId });
    } catch (error) {
      this.verifiedCharacters.restoreState(previous);
      peer.sendJson(envelope('request.rejected', {
        requestId, code: 'profile-proposal-rejected',
        reason: error instanceof Error ? error.message.slice(0, 240) : 'The host rejected this character profile.',
      }));
    }
  }

  private sendVerifiedCharacterProfiles(peer: SessionPeer, playerId: string): void {
    for (const profile of this.verifiedCharacters.listApproved(playerId)) {
      peer.sendJson(envelope('character.profile.approved', { profile: toPublicApprovedCharacterProfile(profile) }));
    }
  }

  private sendApprovedRestCharacterIds(peer: SessionPeer, playerId: string): void {
    peer.sendJson(envelope('rest.approved.characters', {
      characterIds: this.restAuthority.getApprovedCharacterIds(playerId),
    }));
  }

  private async handleVerifiedDiceFieldRoll(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'dice-field-roll-rejected', reason: 'You must be an approved, connected player to roll.' }));
      return;
    }
    const characterId = typeof payload.characterId === 'string' ? payload.characterId : '';
    const characterName = cleanDisplayName(payload.characterName);
    const fieldKey = typeof payload.fieldKey === 'string' ? payload.fieldKey.trim() : '';
    const sourceRevision = typeof payload.sourceRevision === 'string' ? payload.sourceRevision : '';
    const templateId = typeof payload.templateId === 'string' ? payload.templateId : '';
    const templateFingerprint = typeof payload.templateFingerprint === 'string' ? payload.templateFingerprint : '';
    const visibility = payload.visibility;
    const referenceValues = payload.referenceValues;
    const linkFormula = typeof payload.linkFormula === 'string' ? payload.linkFormula.trim() : '';
    const linkLabel = typeof payload.linkLabel === 'string' ? cleanDisplayName(payload.linkLabel)?.slice(0, 80) ?? '' : '';
    const prependTemplateDefaultDice = payload.prependTemplateDefaultDice === true;
    const requestedAdvantage = payload.requestedAdvantage;
    if ((payload.prependTemplateDefaultDice !== undefined && typeof payload.prependTemplateDefaultDice !== 'boolean')
      || (prependTemplateDefaultDice && !linkFormula)
      || (requestedAdvantage !== undefined && !isRequestedAdvantage(requestedAdvantage))) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'dice-field-roll-rejected', reason: 'The queued roll modifier request is invalid.' }));
      return;
    }
    if (!isOpaqueCharacterId(characterId) || !characterName || !fieldKey || fieldKey.length > 100
      || !sourceRevision || sourceRevision.length > 128 || !templateId || templateId.length > 128
      || (templateFingerprint !== '' && !/^[a-f0-9]{64}$/.test(templateFingerprint))
      || !isRollVisibility(visibility) || !isRecord(referenceValues)
      || Object.keys(referenceValues).length > 80
      || Object.values(referenceValues).some((value) => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(Number(value)) > 1_000_000_000)
      || (payload.linkFormula !== undefined && (!linkFormula || linkFormula.length > 500))
      || (payload.linkLabel !== undefined && (!linkLabel || linkLabel.length > 80))) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'dice-field-roll-rejected', reason: 'The Template Dice Field request is invalid.' }));
      return;
    }
    const trustedTemplate = this.verifiedCharacters.getTrustedTemplate(templateId);
    if (!trustedTemplate || (templateFingerprint && trustedTemplate.fingerprint !== templateFingerprint)) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'trusted-template-mismatch', reason: 'The GM has not selected this Template for the session, or its execution fingerprint changed.' }));
      return;
    }
    if (linkFormula) {
      const genericLink = fieldKey === FORGE_GENERIC_ROLL_LINK_FIELD_KEY;
      const field = genericLink ? undefined : trustedTemplate.fields.find((item) => item.key === fieldKey);
      if (!field && !genericLink) {
        peer.sendJson(envelope('request.rejected', { requestId, code: 'roll-link-field-not-in-template', reason: 'This roll link does not belong to a Field in the GM-selected Template.' }));
        return;
      }
      let formulaToRoll = linkFormula;
      if (prependTemplateDefaultDice) {
        try {
          formulaToRoll = prependTemplateDefaultDiceToQueuedFormula(formulaToRoll, trustedTemplate.diceSet);
        } catch (error) {
          peer.sendJson(envelope('request.rejected', { requestId, code: 'template-default-dice-unavailable', reason: error instanceof Error ? error.message.slice(0, 200) : 'The GM Template Dice Set has no valid default dice.' }));
          return;
        }
      }
      formulaToRoll = applyRequestedAdvantage(formulaToRoll, requestedAdvantage as RequestedAdvantage | undefined);
      const parsedLink = parseForgeDiceFormula(formulaToRoll);
      if (!parsedLink.ok) {
        peer.sendJson(envelope('request.rejected', { requestId, code: 'roll-link-formula-invalid', reason: `Invalid Forge roll link formula: ${parsedLink.message}` }));
        return;
      }
      const label = typeof field?.label === 'string' && field.label.trim()
        ? field.label.trim().slice(0, 80)
        : linkLabel || 'Statblock roll';
      await this.executeRoll(peer, player, requestId, {
        characterId, characterName, label, formula: formulaToRoll,
        diceSet: trustedTemplate.diceSet, visibility, sendToAtlas: true,
      });
      return;
    }
    const field = trustedTemplate.diceFields.find((item) => item.fieldKey === fieldKey);
    if (!field) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'dice-field-not-in-template', reason: 'This Field has no formula in the GM-selected Template.' }));
      return;
    }
    const expectedReferences = [...field.references].sort();
    const suppliedReferences = Object.keys(referenceValues).sort();
    if (expectedReferences.length !== suppliedReferences.length
      || expectedReferences.some((reference, index) => reference !== suppliedReferences[index])) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'dice-field-references-mismatch', reason: 'The character values do not match the references required by this Template Field. Refresh the statblock and try again.' }));
      return;
    }
    let formula: string;
    try {
      formula = resolveApprovedDiceFieldFormula({
        fieldKey: field.fieldKey, label: field.label, hostFormula: field.formula, references: field.references,
      }, referenceValues as Record<string, number>, trustedTemplate.fieldKeys);
    } catch (error) {
      peer.sendJson(envelope('request.rejected', {
        requestId, code: 'template-formula-invalid',
        reason: error instanceof Error ? error.message.slice(0, 200) : 'The Template formula could not be resolved with this character values snapshot.',
      }));
      return;
    }
    formula = applyRequestedAdvantage(formula, requestedAdvantage as RequestedAdvantage | undefined);
    await this.executeRoll(peer, player, requestId, {
      characterId,
      characterName,
      label: field.label,
      formula,
      diceSet: trustedTemplate.diceSet,
      visibility,
      sendToAtlas: true,
      ...(field.postRollRules?.length ? { postRollRules: field.postRollRules } : {}),
      ...(field.postRollGroups?.length ? { postRollGroups: field.postRollGroups } : {}),
      ...(field.references.length ? { fieldValues: referenceValues } : {}),
    });
  }

  /** Executes a GM-created manual dice pool directly on the host without going through the player request channel. */
  async rollManualDicePoolAsGM(input: {
    requestId: string; characterId: string; characterName?: string; label?: string;
    dicePool: unknown; modifier?: number; options?: unknown; templateId?: string;
    visibility: import('../roll-log/model.ts').RollVisibility;
  }): Promise<SharedRollLogEntry> {
    if (!this.running || this.stopping) throw new Error('Start the GM session before making a custom dice-pool roll.');
    if (typeof input.requestId !== 'string' || input.requestId.length < 1 || input.requestId.length > 100
      || typeof input.characterId !== 'string' || !input.characterId.trim() || input.characterId.length > 100
      || /[\\/]/.test(input.characterId) || /\.md$/i.test(input.characterId)
      || !isRollVisibility(input.visibility)
      || (input.templateId !== undefined && (typeof input.templateId !== 'string' || !input.templateId.trim()
        || input.templateId.length > 128 || /[\\/\u0000-\u001f]/.test(input.templateId)))) {
      throw new Error('The GM custom dice-pool request is invalid.');
    }
    const duplicate = this.rollLog.list().find((entry) => entry.requestId === input.requestId);
    if (duplicate) return duplicate;

    const characterId = input.characterId.trim();
    const characterName = cleanDisplayName(input.characterName) ?? characterId;
    const label = cleanDisplayName(input.label) ?? 'Dice Pool';
    let diceSet: ForgeTemplateDiceSetContract | undefined;
    if (input.templateId) {
      const trusted = this.verifiedCharacters.getTrustedTemplate(input.templateId);
      if (trusted && isForgeTemplateDiceSet(trusted.diceSet)) diceSet = trusted.diceSet;
    }
    const formula = buildManualDicePoolFormula(input.dicePool, input.modifier ?? 0, input.options, diceSet?.dice);
    const parsed = parseForgeDiceFormula(formula);
    if (!parsed.ok) throw new Error(`Invalid custom dice pool: ${parsed.message}`);

    if (parsed.requestedAdvantage && !diceSet) {
      throw new Error('Advantage/Disadvantage requires a Dice Set from a Template enabled for this session.');
    }
    if (parsed.requestedAdvantage && diceSet && !diceSet[parsed.requestedAdvantage]) {
      throw new Error(`The selected ${diceSet.name} Dice Set does not define ${parsed.requestedAdvantage}.`);
    }

    const gmPlayer: HostPlayer = {
      playerId: 'gm', displayName: 'GM', online: true, connectedAt: Date.now(), lastSeenAt: Date.now(),
      tokenHash: '', peer: null, rollTimes: [], processedRollRequestIds: new Set(), restTimes: [],
    };
    await this.executeRoll(null, gmPlayer, input.requestId, {
      characterId,
      characterName,
      label,
      formula,
      ...(diceSet ? { diceSet } : {}),
      visibility: input.visibility,
      sendToAtlas: true,
      presentation: 'custom-dice-pool',
    });
    const entry = this.rollLog.list().find((candidate) => candidate.requestId === input.requestId);
    if (!entry) throw new Error('The GM host did not publish the custom dice-pool result.');
    return entry;
  }

  /** Executes a GM-local Forge roll link from any rendered Field, without a per-roll approval step. */
  async rollForgeLinkAsGM(input: {
    requestId: string; characterId: string; characterName: string; fieldKey: string; formula: string; linkLabel?: string;
    templateId: string; templateFingerprint: string; localCharacterPath?: string; prependTemplateDefaultDice?: boolean;
    requestedAdvantage?: RequestedAdvantage;
  }): Promise<SharedRollLogEntry> {
    if (!this.running || this.stopping) throw new Error('Start the GM session before rolling from a Forge statblock.');
    if (typeof input.requestId !== 'string' || input.requestId.length < 1 || input.requestId.length > 100
      || !isOpaqueCharacterId(input.characterId) || !cleanDisplayName(input.characterName)
      || typeof input.fieldKey !== 'string' || !input.fieldKey.trim() || input.fieldKey.length > 100
      || typeof input.formula !== 'string' || !input.formula.trim() || input.formula.length > 5000
      || typeof input.templateId !== 'string' || !input.templateId.trim() || input.templateId.length > 128
      || !/^[a-f0-9]{64}$/.test(input.templateFingerprint)
      || (input.prependTemplateDefaultDice !== undefined && typeof input.prependTemplateDefaultDice !== 'boolean')
      || (input.requestedAdvantage !== undefined && !isRequestedAdvantage(input.requestedAdvantage))) {
      throw new Error('The direct Forge roll-link request is invalid.');
    }
    const duplicate = this.rollLog.list().find((entry) => entry.requestId === input.requestId);
    if (duplicate) return duplicate;
    const contract = this.verifiedCharacters.getTrustedTemplate(input.templateId);
    if (!contract || contract.fingerprint !== input.templateFingerprint) {
      throw new Error('This Template is not selected for the session or its fingerprint changed.');
    }
    const genericLink = input.fieldKey === FORGE_GENERIC_ROLL_LINK_FIELD_KEY;
    const field = genericLink ? undefined : contract.fields.find((candidate) => candidate.key === input.fieldKey);
    if (!field && !genericLink) throw new Error('This roll link does not belong to a Field in the GM-selected Template.');
    let formulaToRoll = input.formula.trim();
    if (input.prependTemplateDefaultDice) {
      formulaToRoll = prependTemplateDefaultDiceToQueuedFormula(formulaToRoll, contract.diceSet);
    }
    formulaToRoll = applyRequestedAdvantage(formulaToRoll, input.requestedAdvantage);
    const parsed = parseForgeDiceFormula(formulaToRoll);
    if (!parsed.ok) throw new Error(`Invalid Forge roll link formula: ${parsed.message}`);
    const label = typeof field?.label === 'string' && field.label.trim()
      ? field.label.trim().slice(0, 80)
      : (typeof input.linkLabel === 'string' ? cleanDisplayName(input.linkLabel)?.slice(0, 80) : null) || 'Statblock roll';
    const gmPlayer: HostPlayer = {
      playerId: 'gm', displayName: 'GM', online: true, connectedAt: Date.now(), lastSeenAt: Date.now(),
      tokenHash: '', peer: null, rollTimes: [], processedRollRequestIds: new Set(), restTimes: [],
    };
    await this.executeRoll(null, gmPlayer, input.requestId, {
      characterId: input.characterId,
      characterName: cleanDisplayName(input.characterName)!,
      label,
      formula: formulaToRoll,
      diceSet: contract.diceSet,
      visibility: 'public',
      sendToAtlas: true,
      localCharacterPath: input.localCharacterPath,
    });
    const entry = this.rollLog.list().find((candidate) => candidate.requestId === input.requestId);
    if (!entry) throw new Error('The GM host did not publish the Forge roll-link result.');
    return entry;
  }

  /** Executes a GM-local Forge Dice Field directly, without a network approval step. */
  async rollDiceFieldAsGM(input: {
    requestId: string; characterId: string; characterName: string; fieldKey: string;
    templateId: string; templateFingerprint: string; referenceValues: Record<string, number>;
    localCharacterPath?: string;
    requestedAdvantage?: RequestedAdvantage;
  }): Promise<SharedRollLogEntry> {
    if (!this.running || this.stopping) throw new Error('Start the GM session before rolling from a Forge statblock.');
    if (typeof input.requestId !== 'string' || input.requestId.length < 1 || input.requestId.length > 100
      || !isOpaqueCharacterId(input.characterId) || !cleanDisplayName(input.characterName)
      || typeof input.fieldKey !== 'string' || !input.fieldKey.trim() || input.fieldKey.length > 100
      || typeof input.templateId !== 'string' || !input.templateId.trim() || input.templateId.length > 128
      || !/^[a-f0-9]{64}$/.test(input.templateFingerprint) || !isRecord(input.referenceValues)
      || (input.requestedAdvantage !== undefined && !isRequestedAdvantage(input.requestedAdvantage))) {
      throw new Error('The direct Forge Dice Field roll request is invalid.');
    }
    const duplicate = this.rollLog.list().find((entry) => entry.requestId === input.requestId);
    if (duplicate) return duplicate;
    const contract = this.verifiedCharacters.getTrustedTemplate(input.templateId);
    if (!contract || contract.fingerprint !== input.templateFingerprint) {
      throw new Error('This Template is not selected for the session or its fingerprint changed.');
    }
    const field = contract.diceFields.find((candidate) => candidate.fieldKey === input.fieldKey);
    if (!field) throw new Error('This Field has no executable formula in the GM-selected Template.');
    const expectedReferences = [...field.references].sort();
    const suppliedReferences = Object.keys(input.referenceValues).sort();
    if (expectedReferences.length !== suppliedReferences.length
      || expectedReferences.some((reference, index) => reference !== suppliedReferences[index])
      || Object.values(input.referenceValues).some((value) => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(Number(value)) > 1_000_000_000)) {
      throw new Error('The character values do not match the references required by this Template Field.');
    }
    const formula = applyRequestedAdvantage(resolveApprovedDiceFieldFormula({
      fieldKey: field.fieldKey, label: field.label, hostFormula: field.formula, references: field.references,
    }, input.referenceValues, contract.fieldKeys), input.requestedAdvantage);
    const gmPlayer: HostPlayer = {
      playerId: 'gm', displayName: 'GM', online: true, connectedAt: Date.now(), lastSeenAt: Date.now(),
      tokenHash: '', peer: null, rollTimes: [], processedRollRequestIds: new Set(), restTimes: [],
    };
    await this.executeRoll(null, gmPlayer, input.requestId, {
      characterId: input.characterId,
      characterName: cleanDisplayName(input.characterName)!,
      label: field.label,
      formula,
      diceSet: contract.diceSet,
      visibility: 'public',
      sendToAtlas: true,
      localCharacterPath: input.localCharacterPath,
      ...(field.postRollRules?.length ? { postRollRules: field.postRollRules } : {}),
      ...(field.postRollGroups?.length ? { postRollGroups: field.postRollGroups } : {}),
      ...(field.references.length ? { fieldValues: input.referenceValues } : {}),
    });
    const entry = this.rollLog.list().find((candidate) => candidate.requestId === input.requestId);
    if (!entry) throw new Error('The GM host did not publish the Forge Dice Field roll.');
    return entry;
  }

  private async executeRoll(
    peer: SessionPeer | null,
    player: HostPlayer,
    requestId: string,
    input: {
      characterId: string; characterName: string; label: string; formula: string;
      diceSet?: ForgeTemplateDiceSetContract; visibility: import('../roll-log/model.ts').RollVisibility;
      sendToAtlas?: boolean; localCharacterPath?: string; presentation?: 'custom-dice-pool'; postRollRules?: PostRollRule[]; postRollGroups?: PostRollDieGroupDefinition[]; fieldValues?: Record<string, number>;
    },
  ): Promise<void> {
    if (player.processedRollRequestIds.has(requestId) || this.rollLog.list().some((entry) => entry.requestId === requestId)) {
      peer?.sendJson(envelope('request.rejected', { requestId, reason: 'This roll request was already processed.' }));
      return;
    }
    const now = Date.now();
    player.rollTimes = player.rollTimes.filter((timestamp) => now - timestamp < ROLL_WINDOW_MS);
    if (player.rollTimes.length >= ROLL_LIMIT_PER_WINDOW) {
      peer?.sendJson(envelope('request.rejected', { requestId, reason: 'Roll rate limit exceeded. Please wait before rolling again.' }));
      return;
    }
    player.rollTimes.push(now);
    const parsed = parseForgeDiceFormula(input.formula);
    if (!parsed.ok) {
      peer?.sendJson(envelope('request.rejected', { requestId, code: 'verified-formula-invalid', reason: `Invalid GM Template Dice Formula: ${parsed.message}` }));
      if (!peer) throw new Error(`Invalid GM Template Dice Formula: ${parsed.message}`);
      return;
    }
    if (parsed.requestedAdvantage && !input.diceSet) {
      const reason = 'Advantage/Disadvantage requires a Dice Set that defines its behavior.';
      peer?.sendJson(envelope('request.rejected', { requestId, code: 'dice-set-required-for-advantage', reason }));
      if (!peer) throw new Error(reason);
      return;
    }
    let result;
    try {
      // Atlas roll execution publishes its result to the Atlas Local Player View.
      // That surface is shared with the table, so only public rolls may enter it.
      // Private and GM-only rolls must stay inside the DRT host's local roller.
      const mayPublishToAtlas = input.sendToAtlas === true && input.visibility === 'public';
      result = mayPublishToAtlas && this.atlasRollExecutor
        ? await this.atlasRollExecutor({
          formula: input.formula, ...(input.diceSet ? { diceSet: input.diceSet } : {}), characterId: input.characterId,
          characterName: input.characterName, fieldLabel: input.label, localCharacterPath: input.localCharacterPath,
        })
        : null;
      const wasResolvedByAtlas = result !== null;
      if (!result) result = input.diceSet ? rollForgeFormulaWithDiceSet(input.formula, input.diceSet) : rollForgeFormula(input.formula);
      if (input.diceSet && (!wasResolvedByAtlas || input.presentation === 'custom-dice-pool')) {
        // The local roller assigns a Set Dice look per formula term. A single
        // term such as 2d12 can represent Hope + Fear, so restore trusted
        // identity per die for every local Set Dice roll, including private
        // and GM-only Dice Fields. Custom pools also normalize Atlas results.
        result = applyManualDicePoolSetDiceAppearance(result, input.diceSet);
      }
      if (input.postRollRules?.length) {
        result = { ...result, postRoll: evaluatePostRollRules(result.rolls, input.postRollRules, input.postRollGroups ?? [], input.fieldValues ?? {}) };
      }
    } catch (error) {
      peer?.sendJson(envelope('request.rejected', { requestId, reason: error instanceof Error ? error.message.slice(0, 200) : 'The formula could not be rolled.' }));
      if (!peer) throw error;
      return;
    }
    const entry: SharedRollLogEntry = {
      eventId: randomUUID(), requestId, playerId: player.playerId, playerName: player.displayName,
      characterId: input.characterId, characterName: input.characterName, label: input.label,
      formula: input.formula, result, visibility: input.visibility, createdAt: Date.now(),
    };
    const resultEnvelope = envelope('roll.result', { entry });
    if (Buffer.byteLength(JSON.stringify(resultEnvelope), 'utf8') > 12 * 1024 || result.rolls.length > 120) {
      peer?.sendJson(envelope('request.rejected', { requestId, reason: 'This roll result is too detailed to share in one event. Reduce the number of dice or modifiers.' }));
      if (!peer) throw new Error('The Atlas roll result is too detailed to share in one event.');
      return;
    }
    player.processedRollRequestIds.add(requestId);
    while (player.processedRollRequestIds.size > 500) {
      const oldest = player.processedRollRequestIds.values().next().value as string | undefined;
      if (!oldest) break;
      player.processedRollRequestIds.delete(oldest);
    }
    this.rollLog.add(entry);
    try { await this.persistNow(); }
    catch {
      this.rollLog.remove(entry.eventId);
      player.processedRollRequestIds.delete(requestId);
      peer?.sendJson(envelope('request.rejected', { requestId, code: 'host-persistence-failed', reason: 'The GM host could not durably save this roll, so it was not published.' }));
      if (!peer) throw new Error('The GM host could not durably save this roll.');
      return;
    }
    this.emit({ type: 'roll-created', entry, ...(input.presentation ? { presentation: input.presentation } : {}) });
    peer?.sendJson(envelope('roll.accepted', { requestId, eventId: entry.eventId, visibility: input.visibility }));
    if (input.visibility === 'public') {
      if (peer) {
        // Deliver the authoritative result directly to the player that is
        // waiting to update their Forge sheet, then publish it to the rest of
        // the table without sending a duplicate to that same peer.
        peer.sendJson(resultEnvelope);
        this.broadcastExcept(resultEnvelope, peer);
      } else {
        this.broadcast(resultEnvelope);
      }
    } else if (input.visibility === 'private') {
      peer?.sendJson(resultEnvelope);
    }
  }

  private handleForOthersTargetsRequest(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): void {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'for-others-targets-rejected', reason: 'You must be an approved, connected player to request For Others targets.' }));
      return;
    }
    const sourceCharacterId = typeof payload.sourceCharacterId === 'string' ? payload.sourceCharacterId : '';
    if (!isOpaqueCharacterId(sourceCharacterId)) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'for-others-targets-rejected', reason: 'The source character alias is invalid.' }));
      return;
    }
    if (player.campaignRosterId && !this.verifiedCharacters.getApproved(player.playerId, sourceCharacterId)) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'campaign-character-approval-required', reason: 'Submit this campaign character sheet and wait for GM approval before using Rest.' }));
      return;
    }
    const targets = this.restAuthority.listForOthersTargets(player.playerId, sourceCharacterId)
      .filter((target) => {
        const owner = this.players.get(target.ownerPlayerId);
        return owner?.online === true && (!owner.campaignRosterId || Boolean(this.verifiedCharacters.getApproved(owner.playerId, target.characterId)));
      })
      .map((target) => ({
        characterId: target.characterId,
        characterName: target.characterName.slice(0, 80),
        playerName: (this.players.get(target.ownerPlayerId)?.displayName ?? 'Player').slice(0, 40),
      }));
    peer.sendJson(envelope('rest.for-others.targets', { requestId, targets }));
  }

  private async handleRestProfileSync(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'rest-profile-rejected', reason: 'You must be an approved, connected player to sync a Rest profile.' }));
      return;
    }
    if (!isRecord(payload.profile) || payload.profile.version !== 2 || !isOpaqueCharacterId(payload.profile.characterId)
      || !isRemoteRestProfile(payload.profile) || typeof payload.profile.restFingerprint !== 'string'
      || !/^[a-f0-9]{64}$/.test(payload.profile.restFingerprint)) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'rest-profile-rejected', reason: 'The Rest profile is invalid or exceeds the supported 8 KB limit.' }));
      return;
    }
    try {
      const incoming = payload.profile;
      if (player.campaignRosterId && !this.verifiedCharacters.getApproved(player.playerId, incoming.characterId)) {
        throw Object.assign(new Error('Submit this character sheet and wait for GM approval before requesting Rest approval.'), { code: 'campaign-character-approval-required' });
      }
      const trustedTemplate = this.verifiedCharacters.getTrustedTemplate(incoming.templateId);
      if (!trustedTemplate) {
        throw new Error('This Template is not in the GM session catalog. The GM must select it in Session Templates and refresh the host catalog.');
      }
      if (trustedTemplate.restFingerprint !== incoming.restFingerprint) {
        throw new Error('The Rest rules or Fields do not match the GM-approved Template. Reload the character and sync its Rest profile again.');
      }
      const trustedProjection = createTrustedRestTemplateProjection({
        fields: trustedTemplate.fields as unknown as RestFieldDefinition[],
        recovery: trustedTemplate.recovery,
        layoutBlocks: trustedTemplate.layoutBlocks,
        headerHitPoints: trustedTemplate.headerHitPoints,
      });
      const hostFields = new Map(trustedTemplate.fields.map((field) => [String(field.key), field]));
      const requestedKeys = incoming.snapshot.template.fields.map((field) => String(field.key));
      const projectedKeys = trustedProjection.fields.map((field) => field.key);
      const requestedKeySet = new Set(requestedKeys);
      if (requestedKeySet.size !== requestedKeys.length
        || requestedKeys.length !== projectedKeys.length
        || projectedKeys.some((key) => !requestedKeySet.has(key))) {
        throw new Error('The Rest profile Fields do not match the dependencies of the GM-approved Rest rules. Reload the character and sync its Rest profile again.');
      }
      const sanitized = structuredClone(incoming);
      // Store the same minimized Rest-only projection produced on the player side.
      // Do not copy full Forge Fields or the full statblock layout into this 8 KB profile.
      sanitized.snapshot.template.fields = structuredClone(trustedProjection.fields) as typeof sanitized.snapshot.template.fields;
      sanitized.snapshot.template.recovery = structuredClone(trustedProjection.recovery) as typeof sanitized.snapshot.template.recovery;
      sanitized.snapshot.template.layout = { blocks: structuredClone(trustedProjection.layoutBlocks) };
      if (trustedProjection.headerHitPoints) {
        sanitized.snapshot.template.header = { hitPoints: structuredClone(trustedProjection.headerHitPoints) };
      } else {
        delete sanitized.snapshot.template.header;
      }
      const sanitizedKeys = new Set(trustedProjection.dependencyKeys);
      sanitized.snapshot.data = Object.fromEntries(Object.entries(sanitized.snapshot.data)
        .filter(([key]) => sanitizedKeys.has(key) || key === '__forgeResourceValues'));
      sanitized.numericFields = Object.fromEntries(Object.entries(sanitized.numericFields)
        .filter(([key]) => projectedKeys.includes(key) && (hostFields.get(key)?.type === 'number' || hostFields.get(key)?.type === 'rating')));
      const resourceValueMap = sanitized.snapshot.data.__forgeResourceValues;
      if (isRecord(resourceValueMap)) {
        const allowedResourceKeys = new Set(trustedProjection.resourceKeys);
        sanitized.snapshot.data.__forgeResourceValues = Object.fromEntries(Object.entries(resourceValueMap)
          .filter(([key]) => allowedResourceKeys.has(key)));
      }
      const profile = this.restAuthority.syncProfile(player.playerId, sanitized, player.displayName);
      this.schedulePersist();
      peer.sendJson(envelope('rest.profile.synced', {
        requestId,
        characterId: profile.characterId,
        revision: profile.snapshot.revision,
      }));
    } catch (error) {
      if (error instanceof RestStateApprovalRequiredError) {
        await this.persistNow().catch(() => undefined);
        this.emit({ type: 'rest-state-proposed', proposalId: error.proposalId });
        peer.sendJson(envelope('request.rejected', {
          requestId,
          code: 'rest-state-approval-required',
          reason: error.message.slice(0, 240),
        }));
        return;
      }
      const rejectionCode = error && typeof error === 'object' && 'code' in error
        && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code.slice(0, 80) : 'rest-profile-rejected';
      peer.sendJson(envelope('request.rejected', {
        requestId,
        code: rejectionCode,
        reason: error instanceof Error ? error.message.slice(0, 240) : 'The host rejected this Rest profile.',
      }));
    }
  }

  private async handleRestRequest(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'rest-prepare-rejected', reason: 'You must be an approved, connected player to request Rest.' }));
      return;
    }
    const now = Date.now();
    player.restTimes = player.restTimes.filter((timestamp) => now - timestamp < 60_000);
    if (player.restTimes.length >= 6) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'rest-prepare-rejected', reason: 'Rest request rate limit exceeded. Please wait before trying again.' }));
      return;
    }
    player.restTimes.push(now);

    if (!isOpaqueCharacterId(payload.characterId) || !Array.isArray(payload.picks) || payload.picks.length > 48
      || !isRecord(payload.spends) || Object.keys(payload.spends).length > 128
      || payload.picks.some((pick) => !isRecord(pick)
        || typeof pick.choice !== 'string' || pick.choice.length < 1 || pick.choice.length > 100
        || typeof pick.action !== 'string' || pick.action.length < 1 || pick.action.length > 100
        || (pick.forOther !== undefined && pick.forOther !== true)
        || (pick.targetCharacterId !== undefined && (pick.forOther !== true || !isOpaqueCharacterId(pick.targetCharacterId)))
        || (pick.forOther !== true && pick.targetCharacterId !== undefined)
        || ('targetCharacterName' in pick || 'targetPlayerName' in pick))
      || Object.entries(payload.spends).some(([key, amount]) => key.length < 1 || key.length > 96
        || !Number.isSafeInteger(amount) || Number(amount) < 0 || Number(amount) > 1_000_000)) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'rest-prepare-rejected', reason: 'Rest choices or spend selections are invalid.' }));
      return;
    }
    const requestedCharacterId = typeof payload.characterId === 'string' ? payload.characterId : '';
    if (player.campaignRosterId && !this.verifiedCharacters.getApproved(player.playerId, requestedCharacterId)) {
      peer.sendJson(envelope('request.rejected', {
        requestId,
        code: 'campaign-character-approval-required',
        reason: 'Submit this campaign character sheet and wait for GM approval before using Rest.',
      }));
      return;
    }
    const request: RemoteRestRequest = {
      characterId: requestedCharacterId,
      restButtonId: typeof payload.restButtonId === 'string' ? payload.restButtonId : '',
      picks: payload.picks as RemoteRestRequest['picks'],
      spends: payload.spends as Record<string, number>,
      expectedRevision: typeof payload.expectedRevision === 'string' ? payload.expectedRevision : '',
      idempotencyKey: typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey : '',
    };
    for (const pick of request.picks) {
      if (pick.forOther !== true) continue;
      const targetId = pick.targetCharacterId;
      const approvedTarget = typeof targetId === 'string'
        ? this.restAuthority.listForOthersTargets(player.playerId, request.characterId).find((target) => target.characterId === targetId)
        : undefined;
      const targetPlayer = approvedTarget ? this.players.get(approvedTarget.ownerPlayerId) : undefined;
      const targetSheetApproved = Boolean(approvedTarget && targetPlayer
        && (!targetPlayer.campaignRosterId || this.verifiedCharacters.getApproved(targetPlayer.playerId, approvedTarget.characterId)));
      if (!approvedTarget || !targetPlayer?.online || !targetPlayer.peer || targetPlayer.peer.closed || !targetSheetApproved) {
        peer.sendJson(envelope('request.rejected', {
          requestId,
          code: 'for-others-target-unavailable',
          reason: 'The selected recipient is no longer GM-authorized or is not connected. Refresh the target list and try again.',
        }));
        return;
      }
    }
    try {
      const prepared = await this.restAuthority.prepare(player.playerId, requestId, request);
      await this.persistNow();
      if ('entry' in prepared) {
        peer.sendJson(envelope('rest.committed', { requestId, committed: prepared }));
        return;
      }
      if ('kind' in prepared && prepared.kind === 'for-others') {
        this.sendPendingForOthers(prepared.source.participantPlayerId);
        if (prepared.target) this.sendPendingForOthers(prepared.target.participantPlayerId);
        return;
      }
      const payloadToSend = 'pending' in prepared ? prepared.prepared : prepared;
      const message = envelope('rest.prepared', { prepared: payloadToSend });
      if (Buffer.byteLength(JSON.stringify(message), 'utf8') > 14 * 1024) {
        peer.sendJson(envelope('request.rejected', { requestId, reason: 'The prepared Rest changes are too large to transmit. Reduce the number of affected Resources or Counters.' }));
        return;
      }
      peer.sendJson(message);
    } catch (error) {
      peer.sendJson(envelope('request.rejected', {
        requestId,
        code: 'rest-prepare-rejected',
        reason: error instanceof Error ? error.message.slice(0, 240) : 'The host could not prepare this Rest.',
      }));
    }
  }

  private async handleRestCommitAck(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'You must be an approved, connected player to confirm a Rest commit.' }));
      return;
    }
    const idempotencyKey = typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey : '';
    const characterId = typeof payload.characterId === 'string' ? payload.characterId : '';
    if (typeof payload.success !== 'boolean' || !idempotencyKey || !characterId) {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'The Rest commit acknowledgement is invalid.' }));
      return;
    }
    const pending = this.restAuthority.pendingForPlayer(player.playerId)
      .find((item) => item.idempotencyKey === idempotencyKey);
    const restStateBefore = this.restAuthority.exportState();
    try {
      const committed = this.restAuthority.acknowledge(
        player.playerId,
        player.displayName,
        characterId,
        idempotencyKey,
        payload.success,
        payload.updatedProfile,
        typeof payload.reason === 'string' ? payload.reason : undefined,
      );
      try {
        await this.persistNow();
      } catch (error) {
        // The local Forge file may already be committed. Restore the host's pending
        // snapshot so the same patch can be replayed; its Forge receipt prevents a
        // second application when the player reconnects.
        this.restAuthority.restoreState(restStateBefore);
        throw error;
      }
      const response = envelope('rest.committed', { requestId: committed.entry.requestId, committed });
      this.broadcast(response);
      this.emit({ type: 'rest-created', entry: committed.entry });
    } catch (error) {
      // A negative local-commit acknowledgement is retained as a pending operation.
      // Persist its failure reason for the GM recovery panel, without discarding the
      // prepared patch or unlocking the character for another Rest.
      const stillPending = this.restAuthority.listPendingOperations().some((item) => item.idempotencyKey === idempotencyKey);
      if (stillPending && payload.success === false) {
        try { await this.persistNow(); }
        catch { try { this.restAuthority.restoreState(restStateBefore); } catch { /* preserve the original error */ } }
      }
      peer.sendJson(envelope('request.rejected', {
        requestId: pending?.requestId ?? requestId,
        code: 'rest-commit-rejected',
        reason: error instanceof Error ? error.message.slice(0, 240) : 'The host could not confirm this Rest commit.',
      }));
    }
  }

  private async handleForOthersCommitAck(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'You must be an approved, connected player to confirm a For Others Rest commit.' }));
      return;
    }
    const transactionId = typeof payload.transactionId === 'string' ? payload.transactionId : '';
    const parentIdempotencyKey = typeof payload.parentIdempotencyKey === 'string' ? payload.parentIdempotencyKey : '';
    const participantRole = payload.participantRole;
    const characterId = typeof payload.characterId === 'string' ? payload.characterId : '';
    if (!transactionId || !parentIdempotencyKey || (participantRole !== 'source' && participantRole !== 'target')
      || !characterId || typeof payload.success !== 'boolean') {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'The coordinated For Others acknowledgement is invalid.' }));
      return;
    }
    const restStateBefore = this.restAuthority.exportState();
    try {
      const committed = this.restAuthority.acknowledgeForOthers(
        player.playerId,
        player.displayName,
        transactionId,
        parentIdempotencyKey,
        participantRole,
        characterId,
        payload.success,
        payload.updatedProfile,
        typeof payload.reason === 'string' ? payload.reason : undefined,
      );
      await this.persistNow();
      if (committed) {
        const response = envelope('rest.committed', { requestId: committed.entry.requestId, committed });
        this.broadcast(response);
        this.emit({ type: 'rest-created', entry: committed.entry });
      } else {
        const message = payload.success === true
          ? 'This character has committed its local patch. The GM host is waiting for the other character to confirm.'
          : `The coordinated Rest is paused because this character could not commit its patch: ${typeof payload.reason === 'string' ? payload.reason.slice(0, 180) : 'local Forge commit failed'}`;
        this.broadcast(envelope('rest.for-others.status', {
          transactionId,
          status: payload.success === true ? 'waiting' : 'blocked',
          message,
        }));
      }
    } catch (error) {
      // If the final participant acknowledgement updated the in-memory authority but the
      // durable host snapshot failed, restore the still-pending transaction. The clients
      // can safely replay their local receipts after reconnect without applying twice.
      try { this.restAuthority.restoreState(restStateBefore); } catch { /* retain the original failure */ }
      const reason = error instanceof Error ? error.message.slice(0, 240) : 'The host could not confirm the coordinated Rest commit.';
      const pendingRequest = this.restAuthority.getForOthersPendingRequest(parentIdempotencyKey);
      const sourcePlayer = pendingRequest
        ? [...this.players.values()].find((candidate) => candidate.playerId === pendingRequest.ownerPlayerId && candidate.online)
        : undefined;
      if (pendingRequest && sourcePlayer) {
        sourcePlayer.peer?.sendJson(envelope('request.rejected', {
          requestId: pendingRequest.requestId,
          code: 'for-others-commit-rejected',
          reason,
        }));
      } else {
        peer.sendJson(envelope('request.rejected', { requestId, code: 'for-others-commit-rejected', reason }));
      }
      this.broadcast(envelope('rest.for-others.status', {
        transactionId,
        status: 'blocked',
        message: `The coordinated Rest remains pending. Retry with the original request ID after resolving the local save issue: ${reason}`.slice(0, 240),
      }));
    }
  }

  private getAvailableSessionTemplateDescriptors(): ForgeSessionTemplateDescriptor[] {
    return this.verifiedCharacters.listTrustedTemplates()
      .map((contract) => ({
        templateId: contract.templateId,
        templateName: contract.templateName,
        fingerprint: contract.fingerprint,
      }))
      .sort((left, right) => left.templateName.localeCompare(right.templateName));
  }

  private async handleTemplatePackageRequest(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((item) => item.peer === peer && item.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'template-package-unauthorized', reason: 'Join and receive GM approval before downloading session Templates.' }));
      return;
    }
    const templateId = typeof payload.templateId === 'string' ? payload.templateId.trim() : '';
    if (!templateId || templateId.length > 128 || /[\\/\u0000-\u001f]/.test(templateId)) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'template-package-invalid', reason: 'The requested Template ID is invalid.' }));
      return;
    }
    const trusted = this.verifiedCharacters.getTrustedTemplate(templateId);
    if (!trusted) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'template-package-not-approved', reason: 'This Template is not selected in the GM-approved session catalog.' }));
      return;
    }
    const now = Date.now();
    const recent = (this.templatePackageRequestTimes.get(player.playerId) ?? []).filter((timestamp) => now - timestamp < 60_000);
    if (recent.length >= 6) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'template-package-rate-limit', reason: 'Too many Template downloads were requested. Try again in one minute.' }));
      return;
    }
    recent.push(now);
    this.templatePackageRequestTimes.set(player.playerId, recent);
    if (!this.sessionTemplatePackageProvider) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'template-package-unavailable', reason: 'The GM must update Statblock Forge before session Template downloads are available.' }));
      return;
    }
    try {
      const pkg = await this.sessionTemplatePackageProvider(templateId);
      if (!pkg || pkg.templateId !== templateId || pkg.templateFingerprint !== trusted.fingerprint) {
        throw new Error('The exported Template does not match the GM-approved session catalog. Refresh the GM Template catalog and try again.');
      }
      const bytes = Buffer.from(pkg.contents, 'utf8');
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (pkg.version !== 1 || pkg.sizeBytes !== bytes.byteLength || bytes.byteLength < 1
        || bytes.byteLength > MAX_SESSION_TEMPLATE_PACKAGE_BYTES || pkg.sha256 !== digest
        || !/^[a-f0-9]{64}$/.test(pkg.templateFingerprint)
        || typeof pkg.fileName !== 'string' || !/^[^\\/:*?"<>|\u0000-\u001f]{1,120}\.forgetemplate$/i.test(pkg.fileName)) {
        throw new Error('The exported Template package failed the host integrity or size checks.');
      }
      const encoded = bytes.toString('base64');
      const chunks: string[] = [];
      for (let offset = 0; offset < encoded.length; offset += SESSION_TEMPLATE_PACKAGE_CHUNK_CHARACTERS) {
        chunks.push(encoded.slice(offset, offset + SESSION_TEMPLATE_PACKAGE_CHUNK_CHARACTERS));
      }
      peer.sendJson(envelope('template.package.start', {
        requestId, templateId, templateName: pkg.templateName.slice(0, 120), fileName: pkg.fileName,
        templateFingerprint: pkg.templateFingerprint, sha256: pkg.sha256, sizeBytes: pkg.sizeBytes, chunkCount: chunks.length,
      }));
      for (let index = 0; index < chunks.length; index += 1) {
        if (peer.closed || this.players.get(player.playerId)?.peer !== peer) return;
        peer.sendJson(envelope('template.package.chunk', { requestId, index, data: chunks[index] }));
        if (index < chunks.length - 1) await new Promise((resolve) => setTimeout(resolve, 15));
      }
    } catch (error) {
      peer.sendJson(envelope('request.rejected', {
        requestId, code: 'template-package-failed',
        reason: error instanceof Error ? error.message.slice(0, 220) : 'The GM could not export this Template.',
      }));
    }
  }

  private handleTemplateDiceSetRequest(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): void {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'template-dice-set-unauthorized', reason: 'You must be an approved, connected player to load a Set Dice profile.' }));
      return;
    }
    const templateId = typeof payload.templateId === 'string' ? payload.templateId.trim() : '';
    if (!templateId || templateId.length > 128 || /[\\/\u0000-\u001f]/.test(templateId)) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'invalid-template-identity', reason: 'The selected character Template identity is invalid.' }));
      return;
    }
    // Only a GM-selected Template is exposed. The host supplies its own current
    // fingerprint and the Set Dice profile; the client does not need local JSON.
    const contract = this.verifiedCharacters.getTrustedTemplate(templateId);
    if (!contract || !isForgeTemplateDiceSet(contract.diceSet)) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'template-not-enabled', reason: 'The GM has not enabled this exact Template version for the current session.' }));
      return;
    }
    peer.sendJson(envelope('template.dice-set.response', {
      requestId, templateId, templateFingerprint: contract.fingerprint, diceSet: contract.diceSet,
    }));
  }

  private async handleDicePoolRequest(peer: SessionPeer, requestId: string, payload: Record<string, unknown>): Promise<void> {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'You must be an approved, connected player to roll.' }));
      return;
    }
    const characterId = typeof payload.characterId === 'string' ? payload.characterId.trim().slice(0, 100) : '';
    const characterName = cleanDisplayName(payload.characterName) ?? characterId;
    const label = cleanDisplayName(payload.label) ?? 'Dice Pool';
    const visibility = payload.visibility;
    let formula: string;
    let diceSet: ForgeTemplateDiceSetContract | undefined;
    try {
      formula = buildManualDicePoolFormula(payload.dicePool, payload.modifier ?? 0, payload.options);
    } catch (error) {
      peer.sendJson(envelope('request.rejected', {
        requestId,
        code: 'invalid-dice-pool',
        reason: error instanceof Error ? error.message.slice(0, 200) : 'The dice pool is invalid.',
      }));
      return;
    }
    if (!characterId || /[\\/]/.test(characterId) || /\.md$/i.test(characterId) || !isRollVisibility(visibility)) {
      peer.sendJson(envelope('request.rejected', { requestId, reason: 'Roll request has an invalid character alias or visibility.' }));
      return;
    }
    const requestedSide = parseForgeDiceFormula(formula);
    if (!requestedSide.ok) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'invalid-dice-pool', reason: requestedSide.message }));
      return;
    }
    const requestedAdvantage = requestedSide.requestedAdvantage;
    const suppliedTemplateId = payload.templateId;
    const suppliedFingerprint = payload.templateFingerprint;
    if ((suppliedTemplateId === undefined && suppliedFingerprint !== undefined)
      || (suppliedTemplateId !== undefined && (typeof suppliedTemplateId !== 'string' || suppliedTemplateId.trim().length < 1
        || suppliedTemplateId.length > 128 || /[\\/\u0000-\u001f]/.test(suppliedTemplateId)))
      || (suppliedFingerprint !== undefined && (typeof suppliedFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(suppliedFingerprint)))) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'invalid-template-identity', reason: 'The selected character Template identity is invalid.' }));
      return;
    }
    const approvedProfile = this.verifiedCharacters.getApproved(player.playerId, characterId);
    if (player.campaignRosterId && !approvedProfile) {
      peer.sendJson(envelope('request.rejected', {
        requestId,
        code: 'campaign-character-approval-required',
        reason: 'This campaign requires a GM-approved Forge character sheet. Open Session, submit the character for GM review, and wait for approval before rolling.',
      }));
      return;
    }
    if (approvedProfile) {
      if (suppliedTemplateId !== undefined && approvedProfile.templateId !== suppliedTemplateId) {
        peer.sendJson(envelope('request.rejected', { requestId, code: 'template-profile-mismatch', reason: 'The selected character does not match its GM-approved Template profile.' }));
        return;
      }
      if (suppliedFingerprint !== undefined && approvedProfile.templateFingerprint !== suppliedFingerprint) {
        peer.sendJson(envelope('request.rejected', { requestId, code: 'template-profile-mismatch', reason: 'The selected character does not match its GM-approved Template version.' }));
        return;
      }
      const trusted = this.verifiedCharacters.getTrustedTemplate(approvedProfile.templateId);
      if (trusted && trusted.fingerprint === approvedProfile.templateFingerprint) diceSet = trusted.diceSet;
    } else if (typeof suppliedTemplateId === 'string') {
      // The ID selects only among Templates explicitly enabled by the GM. The
      // authoritative Dice Set and fingerprint always come from this GM host.
      const trusted = this.verifiedCharacters.getTrustedTemplate(suppliedTemplateId);
      if (trusted && (suppliedFingerprint === undefined || trusted.fingerprint === suppliedFingerprint)) diceSet = trusted.diceSet;
      else if (requestedAdvantage) {
        peer.sendJson(envelope('request.rejected', { requestId, code: 'template-not-enabled', reason: 'The GM has not enabled this Template for the current session.' }));
        return;
      }
    }
    if (requestedAdvantage && !diceSet) {
      peer.sendJson(envelope('request.rejected', {
        requestId, code: 'dice-set-required-for-advantage',
        reason: 'Advantage/Disadvantage requires a Forge character whose Template is selected by the GM for this session.',
      }));
      return;
    }
    if (requestedAdvantage && diceSet && !diceSet[requestedAdvantage]) {
      peer.sendJson(envelope('request.rejected', {
        requestId, code: 'dice-set-advantage-unsupported',
        reason: `The selected ${diceSet.name} Dice Set does not define ${requestedAdvantage}.`,
      }));
      return;
    }
    // Rebuild with the GM-authoritative Set Dice groups. Splitting repeated
    // face sizes into separate terms preserves each named die's appearance.
    try {
      formula = buildManualDicePoolFormula(payload.dicePool, payload.modifier ?? 0, payload.options, diceSet?.dice);
    } catch (error) {
      peer.sendJson(envelope('request.rejected', {
        requestId, code: 'invalid-dice-pool',
        reason: error instanceof Error ? error.message.slice(0, 200) : 'The dice pool is invalid.',
      }));
      return;
    }
    const finalFormula = parseForgeDiceFormula(formula);
    if (!finalFormula.ok) {
      peer.sendJson(envelope('request.rejected', { requestId, code: 'invalid-dice-pool', reason: finalFormula.message }));
      return;
    }
    await this.executeRoll(peer, player, requestId, { characterId, characterName, label, formula, ...(diceSet ? { diceSet } : {}), visibility, sendToAtlas: true, presentation: 'custom-dice-pool' });
  }

  private handlePeerClose(peer: SessionPeer): void {
    this.peers.delete(peer);
    const firstMessageTimer = this.firstMessageTimers.get(peer);
    if (firstMessageTimer) clearTimeout(firstMessageTimer);
    this.firstMessageTimers.delete(peer);
    for (const [requestId, pending] of this.pending) {
      if (pending.peer !== peer) continue;
      clearTimeout(pending.timeout);
      this.pending.delete(requestId);
      this.emit({ type: 'join-expired', requestId, displayName: pending.displayName });
    }
    for (const player of this.players.values()) {
      if (player.peer !== peer) continue;
      player.peer = null;
      player.online = false;
      player.lastSeenAt = Date.now();
      this.broadcast(envelope('player.disconnected', { playerId: player.playerId }));
      this.emit({ type: 'player-disconnected', player: this.toPlayerSnapshot(player) });
      // stop() writes one authoritative snapshot after closing every peer. Avoid
      // racing that write with per-peer close persistence during intentional shutdown.
      if (!this.stopping) this.schedulePersist();
      break;
    }
  }

  private sendRollHistory(peer: SessionPeer, playerId: string): void {
    const visible = this.rollLog.list().filter((entry) => entry.visibility === 'public'
      || (entry.visibility === 'private' && entry.playerId === playerId));
    for (const entry of visible.slice(-100)) peer.sendJson(envelope('roll.result', { entry }));
  }

  private sendRestHistory(peer: SessionPeer): void {
    for (const entry of this.restAuthority.getLog().slice(-100)) {
      peer.sendJson(envelope('rest.committed', { requestId: entry.requestId, committed: {
        entry,
        result: { receipt: entry.receipt, calculation: entry.calculation, replayed: true },
      } }));
    }
  }

  private sendPendingForOthers(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player?.online || !player.peer || player.peer.closed) return;
    for (const delivery of this.restAuthority.pendingForOthersDeliveries(playerId)) {
      const message = envelope('rest.for-others.prepared', { delivery });
      if (Buffer.byteLength(JSON.stringify(message), 'utf8') > 14 * 1024) {
        player.peer.sendJson(envelope('request.rejected', {
          requestId: delivery.prepared.requestId,
          code: 'for-others-patch-too-large',
          reason: 'The prepared recipient patch is too large to transmit. Reduce the number of affected Resources or Counters.',
        }));
        continue;
      }
      player.peer.sendJson(message);
    }
  }

  private broadcast(message: unknown): void {
    for (const player of this.players.values()) {
      if (player.online) player.peer?.sendJson(message);
    }
  }

  private broadcastExcept(message: unknown, excludedPeer: SessionPeer): void {
    for (const player of this.players.values()) {
      if (player.online && player.peer !== excludedPeer) player.peer?.sendJson(message);
    }
  }

  private toPlayerSnapshot(player: HostPlayer): HostPlayerSnapshot {
    return {
      playerId: player.playerId,
      displayName: player.displayName,
      online: player.online,
      connectedAt: player.connectedAt,
      lastSeenAt: player.lastSeenAt,
      ...(player.campaignRosterId ? { campaignRosterId: player.campaignRosterId } : {}),
    };
  }

  private emit(event: HostServerEvent): void {
    try { this.onEvent(event); } catch { /* UI listeners must not crash the host. */ }
  }
}

export { DEFAULT_PORT, DEFAULT_MAX_PLAYERS };
