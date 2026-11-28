import type { SessionPeer } from '../server/sessionPeer.ts';
import type { LocalSessionServer, HostServerEvent } from '../server/localSessionServer.ts';
import type { SharedRollLogEntry } from '../roll-log/model.ts';
import type { SharedRestLogEntry } from '../roll-log/restModel.ts';
import type { PersistedSupabaseOutboxItem, PersistedSupabasePlayerOutboxItem } from '../storage/pluginDataRepository.ts';
import { decryptRoomPayload, encryptRoomPayload, type EncryptedRoomPayload } from './roomPayloadCrypto.ts';
export { decryptRoomPayload, encryptRoomPayload } from './roomPayloadCrypto.ts';
export type { EncryptedRoomPayload } from './roomPayloadCrypto.ts';

export interface SupabaseByosConfig { projectUrl: string; publishableKey: string; }
export interface SupabaseAuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userId: string;
}
export interface SupabaseSessionStorage {
  load: (projectUrl: string) => Promise<SupabaseAuthSession | null>;
  save: (projectUrl: string, session: SupabaseAuthSession) => Promise<void>;
  clear: (projectUrl: string) => Promise<void>;
}
export interface SupabaseRoomInvite {
  version: 1;
  provider: 'supabase';
  projectUrl: string;
  publishableKey: string;
  roomId: string;
  inviteToken: string;
  roomSecret: string;
  sessionCode: string;
  gmUserId: string;
  createdAt: number;
  expiresAt?: number;
}
export interface SupabaseRoomEventRow {
  event_id: string;
  event_type: string;
  visibility: 'public' | 'private' | 'gm';
  recipient_user_id: string | null;
  payload: EncryptedRoomPayload;
  created_at: string;
}

export interface SupabaseRoomEventPage {
  events: Array<{ eventId: string; eventType: string; payload: unknown; visibility: string; createdAt: string }>;
  nextCursor: string | null;
}

export interface SupabaseOutboxStore {
  enqueueSupabaseOutbox: (item: Omit<PersistedSupabaseOutboxItem, 'attempts'>) => Promise<void>;
  listSupabaseOutbox: (roomId?: string) => PersistedSupabaseOutboxItem[];
  removeSupabaseOutboxItem: (roomId: string, eventId: string) => Promise<void>;
  recordSupabaseOutboxFailure: (roomId: string, eventId: string, error: string) => Promise<void>;
}

export interface SupabasePlayerOutboxStore {
  enqueueSupabasePlayerOutbox: (item: Omit<PersistedSupabasePlayerOutboxItem, 'attempts'>) => Promise<void>;
  listSupabasePlayerOutbox: (roomId?: string, senderUserId?: string) => PersistedSupabasePlayerOutboxItem[];
  removeSupabasePlayerOutboxItem: (roomId: string, messageId: string) => Promise<void>;
  recordSupabasePlayerOutboxFailure: (roomId: string, messageId: string, error: string) => Promise<void>;
}


export interface SupabasePlayerInviteStore {
  load: (roomId: string) => Promise<SupabaseRoomInvite[]>;
  save: (roomId: string, invites: SupabaseRoomInvite[]) => Promise<void>;
  clear: (roomId: string) => Promise<void>;
}

export interface SupabasePendingPlayerMessage {
  message_id: string;
  sender_user_id: string;
  message_type: string;
  payload: EncryptedRoomPayload;
  created_at: string;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;
export type WebSocketFactory = (url: string) => WebSocket;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function base64UrlDecode(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]{20,512}$/.test(value)) throw new Error('Invalid encoded room credential.');
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function randomToken(bytes = 32): string {
  const value = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(value);
  return base64UrlEncode(value);
}
function parseProjectUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('The Supabase project URL is invalid.'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('Supabase connections require HTTPS. HTTP is allowed only for local development.');
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Use the Supabase project origin only.');
  }
  url.pathname = '';
  return url;
}
function extractUserId(value: unknown): string {
  if (isRecord(value) && isRecord(value.user) && typeof value.user.id === 'string') return value.user.id;
  if (isRecord(value) && typeof value.id === 'string') return value.id;
  throw new Error('Supabase Auth did not return a user ID.');
}
function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function responseError(text: string): string {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    for (const key of ['message', 'msg', 'error_description', 'error']) if (typeof value[key] === 'string') return String(value[key]).slice(0, 240);
  } catch { /* use bounded raw body */ }
  return text.replace(/[\r\n\t]+/g, ' ').slice(0, 180);
}

function isMissingTemplateDownloadSchema(message: string): boolean {
  return /player message type is not allowed|drt_room_inbox_message_type_check|violates check constraint|could not find the function.*drt_send_player_message|schema cache.*drt_send_player_message/i.test(message);
}

function permanentTemplatePackageRequestFailure(error: unknown): { reason: string; code: string } | null {
  if (!(error instanceof Error)) return null;
  if (!/Supabase operation drt_send_player_message failed \((?:400|404|409|413)\)/i.test(error.message)
    && !/Supabase database schema is missing.*session Template downloads/i.test(error.message)) return null;
  if (isMissingTemplateDownloadSchema(error.message)) {
    return {
      code: 'supabase-template-download-schema-outdated',
      reason: 'The Supabase database does not yet allow session Template download requests. Run SUPABASE-MIGRATION-SCHEMA-7-TEMPLATE-DOWNLOAD.sql in the Supabase SQL Editor, then retry the download.',
    };
  }
  return { code: 'template-package-request-rejected', reason: error.message.slice(0, 240) };
}

export class SupabaseByosClient {
  readonly config: SupabaseByosConfig;
  private readonly base: URL;
  private readonly storage: SupabaseSessionStorage;
  private readonly fetcher: FetchLike;
  private session: SupabaseAuthSession | null = null;

  constructor(config: SupabaseByosConfig, storage: SupabaseSessionStorage, fetcher: FetchLike = globalThis.fetch.bind(globalThis)) {
    this.base = parseProjectUrl(config.projectUrl);
    const key = config.publishableKey.trim();
    if (key.length < 20 || key.length > 4096 || /\s/.test(key) || key.startsWith('sb_secret_')) {
      throw new Error('Use a Supabase publishable key or legacy anon key. Secret keys cannot be shipped in this plugin.');
    }
    this.config = { projectUrl: this.base.origin, publishableKey: key };
    this.storage = storage;
    this.fetcher = fetcher;
  }

  get userId(): string {
    if (!this.session) throw new Error('Supabase sign-in is required.');
    return this.session.userId;
  }

  get currentSession(): SupabaseAuthSession | null { return this.session ? { ...this.session } : null; }

  async ensureAnonymousSession(): Promise<SupabaseAuthSession> {
    if (this.session && this.session.expiresAt > Date.now() + 60_000) return { ...this.session };
    if (!this.session) this.session = await this.storage.load(this.config.projectUrl);
    if (this.session && this.session.expiresAt > Date.now() + 60_000) return { ...this.session };
    if (this.session?.refreshToken) {
      try {
        const refreshed = await this.authRequest('/token?grant_type=refresh_token', { refresh_token: this.session.refreshToken });
        this.session = this.toSession(refreshed);
        await this.storage.save(this.config.projectUrl, this.session);
        return { ...this.session };
      } catch {
        await this.storage.clear(this.config.projectUrl);
        this.session = null;
      }
    }
    const signed = await this.authRequest('/signup', { data: {} });
    this.session = this.toSession(signed);
    await this.storage.save(this.config.projectUrl, this.session);
    return { ...this.session };
  }

  async refreshSession(): Promise<SupabaseAuthSession> {
    if (!this.session?.refreshToken) return this.ensureAnonymousSession();
    const refreshed = await this.authRequest('/token?grant_type=refresh_token', { refresh_token: this.session.refreshToken });
    this.session = this.toSession(refreshed);
    await this.storage.save(this.config.projectUrl, this.session);
    return { ...this.session };
  }

  async createRoom(displayName: string, sessionCode: string): Promise<SupabaseRoomInvite> {
    const session = await this.ensureAnonymousSession();
    const roomId = globalThis.crypto.randomUUID();
    // The legacy room token remains private to the GM. Every player receives a
    // separate short-lived token recorded by hash in drt_room_invites.
    const legacyRoomToken = randomToken(32);
    const roomSecret = randomToken(32);
    await this.rpc('drt_create_room', {
      p_room_id: roomId,
      p_invite_token: legacyRoomToken,
      p_display_name: displayName,
    });
    const base: SupabaseRoomInvite = {
      version: 1,
      provider: 'supabase',
      projectUrl: this.config.projectUrl,
      publishableKey: this.config.publishableKey,
      roomId,
      inviteToken: legacyRoomToken,
      roomSecret,
      sessionCode,
      gmUserId: session.userId,
      createdAt: Date.now(),
    };
    return this.createPlayerInvite(base, 24 * 60 * 60);
  }

  async createPlayerInvite(baseInvite: SupabaseRoomInvite, expiresInSeconds = 24 * 60 * 60): Promise<SupabaseRoomInvite> {
    if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 60 || expiresInSeconds > 7 * 24 * 60 * 60) {
      throw new Error('Player invitations must expire between 1 minute and 7 days.');
    }
    const inviteToken = randomToken(32);
    await this.rpc('drt_create_player_invite', {
      p_room_id: baseInvite.roomId,
      p_invite_token: inviteToken,
      p_expires_in_seconds: expiresInSeconds,
    });
    const createdAt = Date.now();
    return { ...baseInvite, inviteToken, createdAt, expiresAt: createdAt + expiresInSeconds * 1000 };
  }

  async revokePlayerInvite(invite: SupabaseRoomInvite): Promise<boolean> {
    const result = await this.rpc<boolean>('drt_revoke_player_invite', {
      p_room_id: invite.roomId,
      p_invite_token: invite.inviteToken,
    });
    return result === true;
  }

  async assertRoomCanResume(invite: SupabaseRoomInvite): Promise<boolean> {
    const result = await this.rpc<boolean>('drt_resume_room', { p_room_id: invite.roomId });
    return result === true;
  }

  async joinRoom(invite: SupabaseRoomInvite, displayName: string): Promise<void> {
    await this.ensureAnonymousSession();
    await this.rpc('drt_join_room', {
      p_room_id: invite.roomId,
      p_invite_token: invite.inviteToken,
      p_display_name: displayName,
    });
  }

  async approveRoomMember(invite: SupabaseRoomInvite, userId: string): Promise<boolean> {
    const result = await this.rpc<boolean>('drt_approve_room_member', { p_room_id: invite.roomId, p_user_id: userId });
    return result === true;
  }

  async rejectRoomMember(invite: SupabaseRoomInvite, userId: string): Promise<boolean> {
    const result = await this.rpc<boolean>('drt_reject_room_member', { p_room_id: invite.roomId, p_user_id: userId });
    return result === true;
  }

  async sendPlayerMessage(invite: SupabaseRoomInvite, messageId: string, messageType: string, payload: EncryptedRoomPayload): Promise<void> {
    await this.rpc('drt_send_player_message', {
      p_room_id: invite.roomId,
      p_message_id: messageId,
      p_message_type: messageType,
      p_payload: payload,
    });
  }

  async listPendingPlayerMessages(
    invite: SupabaseRoomInvite,
    cursor: { createdAt: string; messageId: string } | null = null,
    limit = 100,
  ): Promise<SupabasePendingPlayerMessage[]> {
    const rows = await this.rpc<unknown>('drt_list_pending_player_messages', {
      p_room_id: invite.roomId,
      p_after_created_at: cursor?.createdAt ?? null,
      p_after_message_id: cursor?.messageId ?? null,
      p_limit: Math.max(1, Math.min(200, Math.floor(limit))),
    });
    if (!Array.isArray(rows) || rows.some((row) => !isRecord(row)
      || typeof row.message_id !== 'string' || row.message_id.length < 1 || row.message_id.length > 100
      || !isUuid(row.sender_user_id) || typeof row.message_type !== 'string'
      || !PLAYER_MESSAGE_TYPES.has(row.message_type) || typeof row.created_at !== 'string'
      || !isRecord(row.payload) || row.payload.version !== 1
      || typeof row.payload.iv !== 'string' || typeof row.payload.ciphertext !== 'string')) {
      throw new Error('Supabase returned an invalid pending player-message page.');
    }
    return rows as SupabasePendingPlayerMessage[];
  }

  async acknowledgePlayerMessage(invite: SupabaseRoomInvite, senderUserId: string, messageId: string): Promise<boolean> {
    if (!isUuid(senderUserId) || typeof messageId !== 'string' || messageId.length < 1 || messageId.length > 100) return false;
    return (await this.rpc<boolean>('drt_ack_player_message', {
      p_room_id: invite.roomId,
      p_message_id: messageId,
      p_sender_user_id: senderUserId,
    })) === true;
  }

  async sendGmMessage(invite: SupabaseRoomInvite, recipientUserId: string, messageId: string, messageType: string, payload: EncryptedRoomPayload): Promise<void> {
    await this.rpc('drt_send_gm_message', {
      p_room_id: invite.roomId,
      p_recipient_user_id: recipientUserId,
      p_message_id: messageId,
      p_message_type: messageType,
      p_payload: payload,
    });
  }

  async writeRoomEvent(invite: SupabaseRoomInvite, entry: {
    eventId: string; eventType: string; visibility: 'public' | 'private' | 'gm'; recipientUserId: string | null; payload: EncryptedRoomPayload;
  }): Promise<void> {
    await this.rpc('drt_write_event', {
      p_room_id: invite.roomId,
      p_event_id: entry.eventId,
      p_event_type: entry.eventType,
      p_payload: entry.payload,
      p_visibility: entry.visibility,
      p_recipient_user_id: entry.recipientUserId,
    });
  }

  async listRoomEventsPage(invite: SupabaseRoomInvite, cursor: string | null = null, pageSize = 200): Promise<SupabaseRoomEventPage> {
    await this.ensureAnonymousSession();
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) throw new Error('History page size must be between 1 and 200.');
    const offset = cursor === null ? 0 : Number(cursor);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) throw new Error('The session history cursor is invalid.');
    const url = new URL('/rest/v1/drt_room_events', this.base);
    url.searchParams.set('select', 'event_id,event_type,visibility,recipient_user_id,payload,created_at');
    url.searchParams.set('room_id', `eq.${invite.roomId}`);
    url.searchParams.set('order', 'created_at.asc,event_id.asc');
    url.searchParams.set('limit', String(pageSize));
    url.searchParams.set('offset', String(offset));
    const response = await this.fetcher(url, { headers: this.headers(), cache: 'no-store' });
    const body = await response.text();
    if (!response.ok) throw new Error(`Could not load saved session history (${response.status}). ${responseError(body)}`);
    const rows = JSON.parse(body) as SupabaseRoomEventRow[];
    if (!Array.isArray(rows) || rows.some((row) => !isRecord(row) || typeof row.event_id !== 'string' || typeof row.event_type !== 'string')) {
      throw new Error('Supabase returned an invalid session history response.');
    }
    const events: SupabaseRoomEventPage['events'] = [];
    for (const row of rows) {
      try {
        events.push({ eventId: row.event_id, eventType: row.event_type, payload: await decryptRoomPayload(invite.roomSecret, invite.roomId, row.payload), visibility: row.visibility, createdAt: row.created_at });
      } catch {
        // Keep the page moving; report a bounded integrity warning in the item type.
        events.push({ eventId: row.event_id, eventType: 'unreadable', payload: null, visibility: row.visibility, createdAt: row.created_at });
      }
    }
    return { events, nextCursor: rows.length === pageSize ? String(offset + rows.length) : null };
  }

  async listRoomEvents(invite: SupabaseRoomInvite, limit = 5000): Promise<Array<{ eventId: string; eventType: string; payload: unknown; visibility: string; createdAt: string }>> {
    const maximum = Math.max(1, Math.min(10_000, Math.floor(limit)));
    const all: SupabaseRoomEventPage['events'] = [];
    let cursor: string | null = null;
    do {
      const page = await this.listRoomEventsPage(invite, cursor, Math.min(200, maximum - all.length));
      all.push(...page.events);
      cursor = page.nextCursor;
    } while (cursor !== null && all.length < maximum);
    return all;
  }

  async endRoom(invite: SupabaseRoomInvite): Promise<void> {
    await this.rpc('drt_end_room', { p_room_id: invite.roomId });
  }

  async rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
    const session = await this.ensureAnonymousSession();
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(name)) throw new Error('Invalid Supabase RPC name.');
    const response = await this.fetcher(new URL(`/rest/v1/rpc/${name}`, this.base), {
      method: 'POST', headers: { ...this.headers(), 'content-type': 'application/json' }, body: JSON.stringify(args), cache: 'no-store',
    });
    const body = await response.text();
    if (!response.ok) {
      const detail = responseError(body);
      if (name === 'drt_send_player_message' && args.p_message_type === 'template.package.request' && response.status === 400 && isMissingTemplateDownloadSchema(detail)) {
        throw new Error(`Supabase database schema is missing support for session Template downloads. Run SUPABASE-MIGRATION-SCHEMA-7-TEMPLATE-DOWNLOAD.sql in the Supabase SQL Editor, then retry. Database response: ${detail}`);
      }
      throw new Error(`Supabase operation ${name} failed (${response.status}). ${detail}`);
    }
    if (!body) return undefined as T;
    try { return JSON.parse(body) as T; } catch { return body as T; }
  }

  createRealtimeConnection(webSocketFactory?: WebSocketFactory): SupabaseRealtimeConnection {
    if (!this.session) throw new Error('Sign in before opening Supabase Realtime.');
    return new SupabaseRealtimeConnection(this.config, this.session.accessToken, webSocketFactory);
  }

  private headers(): Record<string, string> {
    if (!this.session) throw new Error('Supabase sign-in is required.');
    return { apikey: this.config.publishableKey, Authorization: `Bearer ${this.session.accessToken}`, Accept: 'application/json' };
  }

  private async authRequest(path: string, payload: Record<string, unknown>): Promise<unknown> {
    const response = await this.fetcher(new URL(`/auth/v1${path}`, this.base), {
      method: 'POST', headers: { apikey: this.config.publishableKey, 'content-type': 'application/json' },
      body: JSON.stringify(payload), cache: 'no-store',
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Supabase Auth failed (${response.status}). ${responseError(text)}`);
    const data = JSON.parse(text) as unknown;
    if (!isRecord(data) || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
      throw new Error('Supabase Auth did not return a usable anonymous session. Enable Anonymous Sign-Ins in Supabase Authentication settings.');
    }
    return data;
  }

  private toSession(value: unknown): SupabaseAuthSession {
    if (!isRecord(value) || typeof value.access_token !== 'string' || typeof value.refresh_token !== 'string') throw new Error('Supabase Auth returned an invalid session.');
    const expiresIn = typeof value.expires_in === 'number' ? value.expires_in : 3600;
    const userId = extractUserId(value);
    return { accessToken: value.access_token, refreshToken: value.refresh_token, expiresAt: Date.now() + Math.max(60, expiresIn) * 1000, userId };
  }
}

interface RealtimeMessage {
  topic?: string; event?: string; payload?: Record<string, unknown>; ref?: string | null; join_ref?: string | null;
}
type RealtimeBroadcastHandler = (payload: Record<string, unknown>) => void;

/** Minimal Supabase Realtime v1 JSON protocol client for private Broadcast channels. */
export class SupabaseRealtimeConnection {
  private readonly config: SupabaseByosConfig;
  private accessToken: string;
  private readonly socketFactory: WebSocketFactory;
  private socket: WebSocket | null = null;
  private readonly channels = new Map<string, { joinRef: string; handlers: RealtimeBroadcastHandler[] }>();
  private readonly pending = new Map<string, { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private counter = 0;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private connectionState: 'disconnected' | 'connecting' | 'connected' = 'disconnected';
  private readonly stateHandlers = new Set<(state: 'disconnected' | 'connecting' | 'connected') => void>();

  constructor(config: SupabaseByosConfig, accessToken: string, socketFactory: WebSocketFactory = (url) => new WebSocket(url)) {
    this.config = config;
    this.accessToken = accessToken;
    this.socketFactory = socketFactory;
  }

  get isConnected(): boolean { return this.connectionState === 'connected' && this.socket?.readyState === WebSocket.OPEN; }
  onStateChange(handler: (state: 'disconnected' | 'connecting' | 'connected') => void): () => void {
    this.stateHandlers.add(handler);
    return () => this.stateHandlers.delete(handler);
  }

  private setConnectionState(state: 'disconnected' | 'connecting' | 'connected'): void {
    if (this.connectionState === state) return;
    this.connectionState = state;
    for (const handler of this.stateHandlers) {
      try { handler(state); } catch { /* observers must not break the transport */ }
    }
  }

  async connect(): Promise<void> {
    if (this.isConnected) return;
    this.setConnectionState('connecting');
    const endpoint = new URL('/realtime/v1/websocket', this.config.projectUrl);
    endpoint.searchParams.set('apikey', this.config.publishableKey);
    endpoint.searchParams.set('vsn', '1.0.0');
    const socket = this.socketFactory(endpoint.toString());
    this.socket = socket;
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Supabase Realtime connection timed out.')), 12_000);
      socket.addEventListener('open', () => { clearTimeout(timeout); this.setConnectionState('connected'); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timeout); this.setConnectionState('disconnected'); reject(new Error('Could not connect to Supabase Realtime. Check whether Realtime is enabled for this project.')); }, { once: true });
      socket.addEventListener('close', () => { clearTimeout(timeout); this.setConnectionState('disconnected'); reject(new Error('Supabase Realtime closed before the connection was ready.')); }, { once: true });
    }).catch((error: unknown) => {
      this.setConnectionState('disconnected');
      throw error;
    });
    socket.addEventListener('message', (event) => this.handleMessage(String(event.data)));
    socket.addEventListener('close', () => {
      this.setConnectionState('disconnected');
      this.failAll(new Error('Supabase Realtime connection closed.'));
    });
    this.heartbeat = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) this.send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: this.nextRef(), join_ref: null });
    }, 20_000);
  }

  async joinPrivateBroadcast(topic: string, handler: RealtimeBroadcastHandler): Promise<void> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error('Connect to Supabase Realtime before joining a channel.');
    if (!/^drt:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:(requests|events|player:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(topic)) throw new Error('Invalid private Dice Roll Together topic.');
    const existing = this.channels.get(topic);
    if (existing) { existing.handlers.push(handler); return; }
    const ref = this.nextRef();
    const record = { joinRef: ref, handlers: [handler] };
    this.channels.set(topic, record);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(ref); this.channels.delete(topic); reject(new Error(`Supabase rejected or timed out joining ${topic.endsWith(':requests') ? 'the request' : 'the events'} channel.`)); }, 12_000);
      this.pending.set(ref, { resolve, reject, timer });
      this.send({
        topic: `realtime:${topic}`,
        event: 'phx_join',
        payload: {
          config: { broadcast: { ack: true, self: false }, presence: { enabled: false }, postgres_changes: [], private: true },
          access_token: this.accessToken,
        },
        ref,
        join_ref: ref,
      });
    });
  }

  updateAccessToken(token: string): void {
    this.accessToken = token;
    for (const [topic, channel] of this.channels) {
      this.send({ topic: `realtime:${topic}`, event: 'access_token', payload: { access_token: token }, ref: this.nextRef(), join_ref: channel.joinRef });
    }
  }

  close(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.setConnectionState('disconnected');
    for (const [topic, channel] of this.channels) {
      this.send({ topic: `realtime:${topic}`, event: 'phx_leave', payload: {}, ref: this.nextRef(), join_ref: channel.joinRef });
    }
    this.channels.clear();
    this.failAll(new Error('Supabase Realtime connection was closed.'));
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Session closed');
  }

  private nextRef(): string { this.counter += 1; return String(this.counter); }
  private send(message: RealtimeMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
  private handleMessage(raw: string): void {
    let message: unknown;
    try { message = JSON.parse(raw); } catch { return; }
    if (!isRecord(message) || typeof message.event !== 'string') return;
    const ref = typeof message.ref === 'string' ? message.ref : null;
    if (message.event === 'phx_reply' && ref) {
      const pending = this.pending.get(ref);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(ref);
      const payload = isRecord(message.payload) ? message.payload : {};
      if (payload.status === 'ok') pending.resolve();
      else pending.reject(new Error('Supabase Realtime channel authorization failed. Check the SQL policies and private-channel setting.'));
      return;
    }
    if (message.event === 'system') {
      const payload = isRecord(message.payload) ? message.payload : {};
      if (payload.status === 'error') this.failAll(new Error(typeof payload.message === 'string' ? payload.message : 'Supabase Realtime reported a channel error.'));
      return;
    }
    if (message.event !== 'broadcast' || typeof message.topic !== 'string') return;
    const topic = message.topic.replace(/^realtime:/, '');
    const channel = this.channels.get(topic);
    if (!channel) return;
    const outer = isRecord(message.payload) ? message.payload : {};
    const inner = isRecord(outer.payload) ? outer.payload : outer;
    for (const handler of channel.handlers) handler(inner);
  }
  private failAll(error: Error): void {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
  }
}

export function encodeSupabaseInvite(invite: SupabaseRoomInvite): string {
  return JSON.stringify(invite);
}
export function parseSupabaseInvite(value: string): SupabaseRoomInvite {
  let source = value.trim();
  if (source.startsWith('obsidian://')) {
    const url = new URL(source);
    source = url.searchParams.get('invite') ?? '';
    try { source = new TextDecoder().decode(Uint8Array.from(atob(source.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); } catch { /* raw JSON remains below */ }
  }
  let raw: unknown;
  try { raw = JSON.parse(source); } catch { throw new Error('Paste the complete Dice Roll Together Supabase invitation.'); }
  if (!isRecord(raw) || raw.version !== 1 || raw.provider !== 'supabase'
    || typeof raw.projectUrl !== 'string' || typeof raw.publishableKey !== 'string'
    || !isUuid(raw.roomId) || typeof raw.inviteToken !== 'string' || typeof raw.roomSecret !== 'string'
    || !/^[A-F0-9]{8}$/i.test(String(raw.sessionCode)) || !isUuid(raw.gmUserId)
    || typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt) || raw.createdAt <= 0) throw new Error('This is not a valid Supabase session invitation.');
  base64UrlDecode(raw.inviteToken);
  base64UrlDecode(raw.roomSecret);
  parseProjectUrl(raw.projectUrl);
  if (raw.publishableKey.startsWith('sb_secret_')) throw new Error('The invitation contains a secret API key and was rejected.');
  if (raw.createdAt > Date.now() + 5 * 60_000) throw new Error('This invitation has an invalid creation time.');
  if (raw.expiresAt !== undefined && (typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt))) {
    throw new Error('This invitation has an invalid expiration time.');
  }
  // Expiration and reuse are enforced by drt_join_room using the authenticated
  // user ID. The same account may resume with a previously consumed token after
  // its first-use window; the client clock is not an authorization boundary.
  return raw as unknown as SupabaseRoomInvite;
}

const PLAYER_MESSAGE_TYPES = new Set([
  'session.join', 'session.resume', 'dice.pool.request', 'template.dice-set.request', 'template.package.request', 'campaign.return.request', 'dice.field.roll', 'character.profile.challenge.request',
  'character.profile.propose', 'rest.profile.sync', 'rest.for-others.targets.request', 'rest.request',
  'rest.commit.ack', 'rest.for-others.commit.ack',
]);

/** Roll requests use their own foreground outbox lane so a stale Rest/profile
 * retry cannot hold a click-to-roll action behind it. */
function isInteractiveRollMessageType(value: string): boolean {
  return value === 'dice.pool.request' || value === 'dice.field.roll';
}

/** Durable inbox replay is only a fallback for a missed Realtime wake-up. */
export const SUPABASE_INBOX_FALLBACK_POLL_MS = 1_500;
export const SUPABASE_PLAYER_OUTBOX_RETRY_MS = 2_000;

class SupabaseExternalPeer implements SessionPeer {
  private closedValue = false;
  private messageHandler: ((message: string) => void) | null = null;
  private closeHandler: (() => void) | null = null;
  readonly userId: string;
  private readonly client: SupabaseByosClient;
  private readonly invite: SupabaseRoomInvite;
  private readonly onPlayerId: (playerId: string, userId: string) => void;
  private readonly onInboxAckFailed: (messageId: string) => void;
  private readonly inboxByRequestId = new Map<string, string>();
  private readonly joinInboxByRequestId = new Map<string, string>();
  private currentJoinInboxId: string | null = null;

  constructor(
    userId: string,
    client: SupabaseByosClient,
    invite: SupabaseRoomInvite,
    onPlayerId: (playerId: string, userId: string) => void,
    onInboxAckFailed: (messageId: string) => void,
  ) {
    this.userId = userId;
    this.client = client;
    this.invite = invite;
    this.onPlayerId = onPlayerId;
    this.onInboxAckFailed = onInboxAckFailed;
  }
  get closed(): boolean { return this.closedValue; }
  onMessage(handler: (message: string) => void): void { this.messageHandler = handler; }
  onClose(handler: () => void): void { this.closeHandler = handler; }

  deliver(message: string, inboxMessageId?: string): void {
    if (this.closedValue) return;
    try {
      const decoded: unknown = JSON.parse(message);
      if (isRecord(decoded) && typeof decoded.messageId === 'string' && inboxMessageId) {
        this.inboxByRequestId.set(decoded.messageId, inboxMessageId);
        if (decoded.type === 'session.join' || decoded.type === 'session.resume') this.currentJoinInboxId = inboxMessageId;
      }
    } catch { /* the host protocol will reject malformed JSON */ }
    this.messageHandler?.(message);
  }

  sendJson(value: unknown): boolean {
    if (this.closedValue) return false;
    const record = isRecord(value) ? value : null;
    const type = record && typeof record.type === 'string' ? record.type : 'server.message';
    const messageId = record && typeof record.messageId === 'string' ? record.messageId : globalThis.crypto.randomUUID();
    const payload = record && isRecord(record.payload) ? record.payload : {};
    // Visible roll results immediately follow roll.accepted. Over Supabase,
    // publishing both required two private-channel RPCs; the result is the
    // authoritative acknowledgement and is sent with the inbox ack instead.
    if (type === 'roll.accepted' && payload.visibility !== 'gm-only') return true;
    const nestedEntry = isRecord(payload.entry) ? payload.entry : {};
    const nestedPrepared = isRecord(payload.prepared) ? payload.prepared : {};
    const requestId = typeof payload.requestId === 'string' ? payload.requestId
      : typeof nestedEntry.requestId === 'string' ? nestedEntry.requestId
        : typeof nestedPrepared.requestId === 'string' ? nestedPrepared.requestId : '';
    if (type === 'session.pending' && requestId && this.currentJoinInboxId) {
      // A join request is not complete until the GM admits or rejects the player.
      this.joinInboxByRequestId.set(requestId, this.currentJoinInboxId);
    }
    const isFinalJoinResponse = type === 'session.approved' || type === 'session.rejected';
    const inboxMessageId = requestId
      ? (this.joinInboxByRequestId.get(requestId) ?? this.inboxByRequestId.get(requestId) ?? null)
      : (isFinalJoinResponse ? this.currentJoinInboxId : null);
    const isJoinApproval = type === 'session.approved' && requestId !== '' && this.joinInboxByRequestId.has(requestId);
    const isJoinRejection = type === 'session.rejected'
      && ((requestId !== '' && this.joinInboxByRequestId.has(requestId)) || this.currentJoinInboxId !== null);
    void (async () => {
      if (isJoinApproval) {
        const approved = await this.client.approveRoomMember(this.invite, this.userId);
        if (!approved) throw new Error('The database did not approve this room member.');
        if (typeof payload.playerId === 'string') this.onPlayerId(payload.playerId, this.userId);
      } else if (isJoinRejection) {
        await this.client.rejectRoomMember(this.invite, this.userId);
      }
      const encrypted = await encryptRoomPayload(this.invite.roomSecret, this.invite.roomId, value);
      await this.client.sendGmMessage(this.invite, this.userId, messageId, type, encrypted);
      if (inboxMessageId && type !== 'session.pending') {
        const acknowledged = await this.client.acknowledgePlayerMessage(this.invite, this.userId, inboxMessageId);
        if (!acknowledged) throw new Error('The Supabase inbox did not acknowledge the delivered player request.');
        for (const [key, id] of this.inboxByRequestId) if (id === inboxMessageId) this.inboxByRequestId.delete(key);
        for (const [key, id] of this.joinInboxByRequestId) if (id === inboxMessageId) this.joinInboxByRequestId.delete(key);
        if (this.currentJoinInboxId === inboxMessageId) this.currentJoinInboxId = null;
      }
    })().catch(() => {
      if (inboxMessageId) this.onInboxAckFailed(inboxMessageId);
      this.close(1011, 'Could not deliver the GM response');
    });
    return true;
  }

  close(code = 1000, reason = ''): void {
    if (this.closedValue) return;
    if (code !== 1000) {
      const message = { protocol: 1, type: 'transport.close', messageId: globalThis.crypto.randomUUID(), sentAt: Date.now(), payload: { code, reason: reason.slice(0, 120) } };
      void encryptRoomPayload(this.invite.roomSecret, this.invite.roomId, message)
        .then((encrypted) => this.client.sendGmMessage(this.invite, this.userId, message.messageId, message.type, encrypted))
        .catch(() => undefined);
    }
    this.closedValue = true;
    this.closeHandler?.();
  }
}

export class SupabaseRoomHostBridge {
  readonly client: SupabaseByosClient;
  private readonly hostServer: LocalSessionServer;
  private readonly onChanged: () => void;
  private connection: SupabaseRealtimeConnection | null = null;
  private invite: SupabaseRoomInvite | null = null;
  private readonly peers = new Map<string, SupabaseExternalPeer>();
  private readonly playerIdToUserId = new Map<string, string>();
  private stopping = false;
  private authRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private outboxRetryTimer: ReturnType<typeof setInterval> | null = null;
  private outboxStore: SupabaseOutboxStore | null;
  private inviteStore: SupabasePlayerInviteStore | null;
  private outboxFlush: Promise<void> = Promise.resolve();
  private inboxPollTimer: ReturnType<typeof setInterval> | null = null;
  private inboxPoll: Promise<void> = Promise.resolve();
  private readonly receivedInboxIds = new Set<string>();
  private readonly processingInboxIds = new Set<string>();
  private readonly playerInvites = new Map<string, SupabaseRoomInvite>();

  constructor(
    client: SupabaseByosClient,
    hostServer: LocalSessionServer,
    onChanged: () => void = () => undefined,
    outboxStore: SupabaseOutboxStore | null = null,
    inviteStore: SupabasePlayerInviteStore | null = null,
  ) {
    this.client = client;
    this.hostServer = hostServer;
    this.onChanged = onChanged;
    this.outboxStore = outboxStore;
    this.inviteStore = inviteStore;
  }

  getInvitation(): SupabaseRoomInvite | null { return this.invite ? { ...this.invite } : null; }
  get isConnected(): boolean { return this.connection?.isConnected ?? false; }

  async start(displayName: string, sessionCode: string): Promise<SupabaseRoomInvite> {
    if (this.invite) throw new Error('A Supabase online room is already active.');
    await this.client.ensureAnonymousSession();
    const invite = await this.client.createRoom(displayName, sessionCode);
    const connection = this.client.createRealtimeConnection();
    connection.onStateChange?.(() => this.onChanged());
    try {
      await connection.connect();
      await connection.joinPrivateBroadcast(`drt:${invite.roomId}:requests`, (payload) => { void this.handlePlayerRequest(payload); });
      this.invite = invite;
      this.playerInvites.set(invite.inviteToken, invite);
      this.connection = connection;
      this.stopping = false;
      await this.persistPlayerInvites();
      this.startBackgroundTasks();
      this.onChanged();
      void this.flushPendingOutbox().catch(() => undefined);
      void this.replayPendingPlayerMessages().catch((error) => console.warn('[Dice Roll Together] Could not replay pending Supabase requests:', error));
      return { ...invite };
    } catch (error) {
      connection.close();
      try { await this.client.endRoom(invite); } catch { /* best effort cleanup */ }
      throw error;
    }
  }

  async resume(invite: SupabaseRoomInvite, freshSessionCode: string): Promise<SupabaseRoomInvite> {
    if (this.invite) throw new Error('A Supabase online room is already active.');
    await this.client.ensureAnonymousSession();
    if (this.client.userId !== invite.gmUserId) throw new Error('The saved online room belongs to a different anonymous GM identity. Unlock the matching local cloud identity.');
    if (!await this.client.assertRoomCanResume(invite)) throw new Error('This Supabase room has ended or the current account is not its GM.');

    const restoredBase = { ...invite, sessionCode: freshSessionCode };
    const restored = await this.client.createPlayerInvite(restoredBase, 24 * 60 * 60);
    const connection = this.client.createRealtimeConnection();
    connection.onStateChange?.(() => this.onChanged());
    await connection.connect();
    try {
      await connection.joinPrivateBroadcast(`drt:${restored.roomId}:requests`, (payload) => { void this.handlePlayerRequest(payload); });
      this.invite = restored;
      this.connection = connection;
      this.stopping = false;

      const savedInvites = this.inviteStore ? await this.inviteStore.load(restored.roomId) : [];
      const validSaved = savedInvites.filter((item) => item.roomId === restored.roomId
        && item.gmUserId === restored.gmUserId && item.projectUrl === restored.projectUrl);
      // Retain the newest 23 saved invites plus this fresh resume invite. Older
      // tokens are revoked at the database before they are dropped locally.
      const retained = validSaved.sort((a, b) => b.createdAt - a.createdAt).slice(0, 23);
      const retainedTokens = new Set(retained.map((item) => item.inviteToken));
      for (const oldInvite of validSaved) {
        if (!retainedTokens.has(oldInvite.inviteToken)) {
          try { await this.client.revokePlayerInvite(oldInvite); } catch { /* expired/revoked tokens remain unusable */ }
        }
      }
      this.playerInvites.clear();
      for (const item of retained) this.playerInvites.set(item.inviteToken, item);
      this.playerInvites.set(restored.inviteToken, restored);
      await this.persistPlayerInvites();
      this.startBackgroundTasks();
      this.onChanged();
      await this.flushPendingOutbox();
      await this.replayPendingPlayerMessages();
      return { ...restored };
    } catch (error) {
      connection.close();
      this.invite = null;
      this.connection = null;
      throw error;
    }
  }

  async createPlayerInvitation(expiresInSeconds = 24 * 60 * 60): Promise<SupabaseRoomInvite> {
    if (!this.invite || this.stopping) throw new Error('Start an online session before creating a player invitation.');
    if (this.playerInvites.size >= 24) throw new Error('This room already has 24 saved player invitations. Revoke an older invitation before creating another.');
    const invitation = await this.client.createPlayerInvite(this.invite, expiresInSeconds);
    this.playerInvites.set(invitation.inviteToken, invitation);
    try {
      await this.persistPlayerInvites();
    } catch (error) {
      this.playerInvites.delete(invitation.inviteToken);
      try { await this.client.revokePlayerInvite(invitation); } catch { /* database-side expiry remains the final boundary */ }
      throw error;
    }
    this.onChanged();
    return { ...invitation };
  }

  async revokePlayerInvitation(inviteToken: string): Promise<boolean> {
    const invitation = this.playerInvites.get(inviteToken);
    if (!invitation) return false;
    const revoked = await this.client.revokePlayerInvite(invitation);
    if (revoked) {
      this.playerInvites.delete(inviteToken);
      await this.persistPlayerInvites();
    }
    this.onChanged();
    return revoked;
  }

  async flushPendingOutbox(): Promise<void> {
    const current = this.invite;
    if (!current || this.stopping || !this.outboxStore) return;
    const operation = this.outboxFlush.then(async () => {
      const pending = this.outboxStore!.listSupabaseOutbox(current.roomId).sort((a, b) => a.createdAt - b.createdAt);
      for (const item of pending) {
        try {
          await this.client.writeRoomEvent(current, {
            eventId: item.eventId, eventType: item.eventType, visibility: item.visibility,
            recipientUserId: item.recipientUserId, payload: item.payload,
          });
          await this.outboxStore!.removeSupabaseOutboxItem(item.roomId, item.eventId);
        } catch (error) {
          await this.outboxStore!.recordSupabaseOutboxFailure(item.roomId, item.eventId, error instanceof Error ? error.message : String(error));
          break;
        }
      }
      this.onChanged();
    });
    this.outboxFlush = operation.catch(() => undefined);
    await operation;
  }

  async handleHostEvent(event: HostServerEvent): Promise<void> {
    const invite = this.invite;
    if (!invite || this.stopping || (event.type !== 'roll-created' && event.type !== 'rest-created')) return;
    let eventId: string;
    let eventType: string;
    let visibility: 'public' | 'private' | 'gm';
    let recipientUserId: string | null = null;
    let entry: unknown;
    if (event.type === 'roll-created') {
      entry = event.entry;
      eventId = event.entry.eventId;
      eventType = 'roll';
      visibility = event.entry.visibility === 'gm-only' ? 'gm' : event.entry.visibility;
      recipientUserId = visibility === 'private' ? this.playerIdToUserId.get(event.entry.playerId) ?? null : null;
      if (visibility === 'private' && !recipientUserId) return;
    } else {
      entry = event.entry;
      eventId = event.entry.eventId;
      eventType = 'rest';
      visibility = 'public';
    }
    const payload = await encryptRoomPayload(invite.roomSecret, invite.roomId, entry);
    if (this.outboxStore) {
      await this.outboxStore.enqueueSupabaseOutbox({ roomId: invite.roomId, eventId, eventType, visibility, recipientUserId, payload, createdAt: Date.now() });
      await this.flushPendingOutbox();
    } else {
      await this.client.writeRoomEvent(invite, { eventId, eventType, visibility, recipientUserId, payload });
    }
  }

  async stop(endRoom = true): Promise<void> {
    if (endRoom && this.invite && this.outboxStore) {
      await this.flushPendingOutbox();
      const remaining = this.outboxStore.listSupabaseOutbox(this.invite.roomId);
      if (remaining.length > 0) throw new Error(`Cannot end the online room yet: ${remaining.length} encrypted event(s) are still waiting to sync. Keep the host active and reconnect to Supabase.`);
    }
    this.stopping = true;
    if (this.authRefreshTimer) clearInterval(this.authRefreshTimer);
    if (this.outboxRetryTimer) clearInterval(this.outboxRetryTimer);
    if (this.inboxPollTimer) clearInterval(this.inboxPollTimer);
    this.authRefreshTimer = null;
    this.outboxRetryTimer = null;
    this.inboxPollTimer = null;
    this.connection?.close();
    this.connection = null;
    for (const peer of this.peers.values()) peer.close(1001, 'Online session ended');
    this.peers.clear();
    this.playerIdToUserId.clear();
    const invite = this.invite;
    if (invite && endRoom) {
      await this.client.endRoom(invite);
      await this.inviteStore?.clear(invite.roomId);
    }
    this.invite = null;
    this.playerInvites.clear();
    this.receivedInboxIds.clear();
    this.onChanged();
  }

  private async refreshAuth(): Promise<void> {
    if (this.stopping || !this.connection) return;
    try {
      const previous = this.client.currentSession?.accessToken;
      const session = await this.client.ensureAnonymousSession();
      if (session.accessToken !== previous) this.connection.updateAccessToken(session.accessToken);
    } catch (error) {
      this.onChanged();
      console.error('[Dice Roll Together] Supabase host authentication refresh failed:', error);
      await this.stop(false);
    }
  }

  private async handlePlayerRequest(message: Record<string, unknown>, inboxMessageId?: string): Promise<void> {
    const invite = this.invite;
    if (!invite || this.stopping) return;
    const senderUserId = message.sender_user_id;
    const encrypted = message.payload;
    const durableId = typeof message.message_id === 'string' ? message.message_id : inboxMessageId;
    if (!isUuid(senderUserId)) return;
    if (durableId && (this.receivedInboxIds.has(durableId) || this.processingInboxIds.has(durableId))) return;
    if (durableId) this.processingInboxIds.add(durableId);
    const discardMalformedInboxItem = async () => {
      if (!durableId) return;
      try { await this.client.acknowledgePlayerMessage(invite, senderUserId, durableId); }
      catch (error) { console.warn('[Dice Roll Together] Could not acknowledge a malformed Supabase inbox item:', error); }
    };
    try {
      if (senderUserId === invite.gmUserId) { await discardMalformedInboxItem(); return; }
      let decoded: unknown;
      try { decoded = await decryptRoomPayload(invite.roomSecret, invite.roomId, encrypted); }
      catch { await discardMalformedInboxItem(); return; }
      if (!isRecord(decoded) || decoded.protocol !== 1 || typeof decoded.type !== 'string'
        || typeof decoded.messageId !== 'string' || !isRecord(decoded.payload)) {
        await discardMalformedInboxItem();
        return;
      }
      if (!PLAYER_MESSAGE_TYPES.has(decoded.type)) { await discardMalformedInboxItem(); return; }
      if (typeof message.message_type === 'string' && message.message_type !== decoded.type) { await discardMalformedInboxItem(); return; }
      if (durableId) {
        this.receivedInboxIds.add(durableId);
        if (this.receivedInboxIds.size > 10_000) {
          const oldest = this.receivedInboxIds.values().next().value;
          if (oldest) this.receivedInboxIds.delete(oldest);
        }
      }
      let peer = this.peers.get(senderUserId);
      if (!peer || peer.closed) {
        peer = new SupabaseExternalPeer(senderUserId, this.client, invite, (playerId, userId) => this.playerIdToUserId.set(playerId, userId), (messageId) => this.receivedInboxIds.delete(messageId));
        this.peers.set(senderUserId, peer);
        this.hostServer.attachExternalPeer(peer, `supabase:${senderUserId}`);
      }
      peer.deliver(JSON.stringify(decoded), durableId ?? undefined);
      // Refresh even if the underlying server rejects a malformed/duplicate
      // handshake without emitting a join-request event. The view coalesces this.
      this.onChanged();
    } finally {
      if (durableId) this.processingInboxIds.delete(durableId);
    }
  }

  private startBackgroundTasks(): void {
    if (this.authRefreshTimer) clearInterval(this.authRefreshTimer);
    if (this.outboxRetryTimer) clearInterval(this.outboxRetryTimer);
    if (this.inboxPollTimer) clearInterval(this.inboxPollTimer);
    this.authRefreshTimer = setInterval(() => { void this.refreshAuth(); }, 30_000);
    this.outboxRetryTimer = setInterval(() => { void this.flushPendingOutbox().catch(() => undefined); }, 5_000);
    this.inboxPollTimer = setInterval(() => { void this.replayPendingPlayerMessages().catch((error) => console.warn('[Dice Roll Together] Supabase inbox polling failed:', error)); }, SUPABASE_INBOX_FALLBACK_POLL_MS);
  }

  private async persistPlayerInvites(): Promise<void> {
    const invite = this.invite;
    if (!invite || !this.inviteStore) return;
    await this.inviteStore.save(invite.roomId, [...this.playerInvites.values()].map((item) => ({ ...item })));
  }

  private async replayPendingPlayerMessages(): Promise<void> {
    const invite = this.invite;
    if (!invite || this.stopping) return;
    const current = this.inboxPoll.then(async () => {
      let cursor: { createdAt: string; messageId: string } | null = null;
      let scanned = 0;
      // Keyset pagination avoids skipping rows when earlier requests are acked
      // while the host is scanning a long inbox.
      while (scanned < 5000 && !this.stopping && this.invite?.roomId === invite.roomId) {
        const page = await this.client.listPendingPlayerMessages(invite, cursor, 100);
        if (page.length === 0) break;
        for (const item of page) {
          await this.handlePlayerRequest({
            sender_user_id: item.sender_user_id,
            message_id: item.message_id,
            message_type: item.message_type,
            payload: item.payload,
          }, item.message_id);
        }
        scanned += page.length;
        const last = page[page.length - 1]!;
        cursor = { createdAt: last.created_at, messageId: last.message_id };
        if (page.length < 100) break;
      }
    });
    this.inboxPoll = current.catch(() => undefined);
    await current;
  }

}

export interface SupabasePlayerSocketOptions {
  config: SupabaseByosConfig;
  invite: SupabaseRoomInvite;
  displayName: string;
  storage: SupabaseSessionStorage;
  fetcher?: FetchLike;
  webSocketFactory?: WebSocketFactory;
  outboxStore?: SupabasePlayerOutboxStore;
}

/** WebSocket-compatible adapter so the existing player protocol can run over private Supabase channels. */
export class SupabasePlayerSocket {
  binaryType: BinaryType = 'arraybuffer';
  bufferedAmount = 0;
  extensions = '';
  protocol = '';
  url = 'supabase://dice-roll-together';
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  private readonly target = new EventTarget();
  private state = WebSocket.CONNECTING;
  private readonly invite: SupabaseRoomInvite;
  private readonly client: SupabaseByosClient;
  private readonly displayName: string;
  private readonly webSocketFactory?: WebSocketFactory;
  private history: Array<{ eventId: string; eventType: string; payload: unknown; visibility: string; createdAt: string }>;
  private authRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private connection: SupabaseRealtimeConnection | null = null;
  private connectionStateUnsubscribe: (() => void) | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectPromise: Promise<void> | null = null;
  private reconnectAttempt = 0;
  private realtimeReady = false;
  private wasBackgrounded = false;
  private lifecycleListenersAttached = false;
  private closed = false;
  private eventsSubscribed = false;
  private historyLoaded = false;
  private sessionApproved = false;
  private pendingApprovalMessage: Record<string, unknown> | null = null;
  private readonly outboxStore: SupabasePlayerOutboxStore | null;
  private playerOutboxRetryTimer: ReturnType<typeof setInterval> | null = null;
  private playerOutboxFlush: Promise<void> = Promise.resolve();
  private playerRollOutboxFlush: Promise<void> = Promise.resolve();
  private readonly playerOutboxInFlight = new Set<string>();

  private readonly handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      this.wasBackgrounded = true;
      return;
    }
    if (!this.wasBackgrounded || this.closed) return;
    this.wasBackgrounded = false;
    // Mobile WebViews are routinely suspended while the screen is locked. A
    // socket can still report OPEN after waking even though its TCP session is
    // stale, so replace it rather than trusting readyState alone.
    this.forceRealtimeReconnect();
  };

  private readonly handleWindowBlur = (): void => {
    if (!this.closed) this.wasBackgrounded = true;
  };

  private readonly handleNetworkWake = (): void => {
    if (this.closed || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    if (this.wasBackgrounded) {
      this.wasBackgrounded = false;
      this.forceRealtimeReconnect();
      return;
    }
    if (!this.connection?.isConnected) this.scheduleRealtimeReconnect(0);
  };

  private constructor(client: SupabaseByosClient, invite: SupabaseRoomInvite, displayName: string, history: Array<{ eventId: string; eventType: string; payload: unknown; visibility: string; createdAt: string }>, outboxStore: SupabasePlayerOutboxStore | null = null, webSocketFactory?: WebSocketFactory) {
    this.client = client; this.invite = invite; this.displayName = displayName; this.history = history; this.outboxStore = outboxStore; this.webSocketFactory = webSocketFactory;
  }

  static async create(options: SupabasePlayerSocketOptions): Promise<SupabasePlayerSocket> {
    const client = new SupabaseByosClient(options.config, options.storage, options.fetcher);
    await client.joinRoom(options.invite, options.displayName);
    const socket = new SupabasePlayerSocket(client, options.invite, options.displayName, [], options.outboxStore ?? null, options.webSocketFactory);
    await socket.openRealtimeConnection(false);
    socket.state = WebSocket.OPEN;
    socket.attachLifecycleListeners();
    socket.authRefreshTimer = setInterval(() => { void socket.refreshAuth(); }, 30_000);
    if (socket.outboxStore) socket.playerOutboxRetryTimer = setInterval(() => { void socket.flushPendingPlayerOutbox(); }, SUPABASE_PLAYER_OUTBOX_RETRY_MS);
    queueMicrotask(() => socket.dispatch(new Event('open')));
    return socket;
  }

  private async openRealtimeConnection(restoreApprovedSession: boolean): Promise<void> {
    if (this.closed) throw new Error('The player session transport is closed.');
    const currentSession = this.client.currentSession;
    if (!currentSession) await this.client.ensureAnonymousSession();
    else if (currentSession.expiresAt <= Date.now() + 60_000) await this.client.refreshSession();
    const connection = this.client.createRealtimeConnection(this.webSocketFactory);
    this.connection = connection;
    this.connectionStateUnsubscribe = connection.onStateChange((state) => {
      if (state === 'disconnected' && this.connection === connection && !this.closed && this.realtimeReady) {
        this.detachRealtimeConnection(connection);
        this.scheduleRealtimeReconnect();
      }
    });

    try {
      await connection.connect();
      // Pending users may subscribe only to their own control channel. The GM's
      // approval RPC promotes the membership before session.approved is delivered.
      await connection.joinPrivateBroadcast(`drt:${this.invite.roomId}:player:${this.client.userId}`, (payload) => { void this.handleGmMessage(payload); });
      if (restoreApprovedSession && this.sessionApproved) {
        await connection.joinPrivateBroadcast(`drt:${this.invite.roomId}:events`, (payload) => { void this.handleGmMessage(payload); });
        this.eventsSubscribed = true;
        // Replay the durable history after every mobile foreground reconnect.
        // The player client deduplicates by eventId, so this closes wake-up gaps
        // without duplicating entries that arrived over Broadcast already.
        this.history = await this.client.listRoomEvents(this.invite);
        this.historyLoaded = true;
        for (const historyMessage of this.getHistoryMessages()) {
          this.dispatch(new MessageEvent('message', { data: historyMessage }));
        }
        if (this.pendingApprovalMessage) {
          this.dispatch(new MessageEvent('message', { data: JSON.stringify(this.pendingApprovalMessage) }));
          this.pendingApprovalMessage = null;
        }
      } else {
        this.eventsSubscribed = false;
      }
      if (!connection.isConnected) throw new Error('Supabase Realtime disconnected while joining the player channels.');
      this.realtimeReady = true;
      this.reconnectAttempt = 0;
      if (this.outboxStore && this.sessionApproved) void this.flushPendingPlayerOutbox().catch(() => undefined);
    } catch (error) {
      this.detachRealtimeConnection(connection);
      throw error;
    }
  }

  private attachLifecycleListeners(): void {
    if (this.lifecycleListenersAttached) return;
    this.lifecycleListenersAttached = true;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.handleVisibilityChange);
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', this.handleWindowBlur);
      window.addEventListener('focus', this.handleNetworkWake);
      window.addEventListener('pageshow', this.handleNetworkWake);
      window.addEventListener('online', this.handleNetworkWake);
    }
  }

  private detachLifecycleListeners(): void {
    if (!this.lifecycleListenersAttached) return;
    this.lifecycleListenersAttached = false;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', this.handleWindowBlur);
      window.removeEventListener('focus', this.handleNetworkWake);
      window.removeEventListener('pageshow', this.handleNetworkWake);
      window.removeEventListener('online', this.handleNetworkWake);
    }
  }

  private detachRealtimeConnection(connection: SupabaseRealtimeConnection): void {
    if (this.connection !== connection) return;
    this.connection = null;
    this.eventsSubscribed = false;
    const unsubscribe = this.connectionStateUnsubscribe;
    this.connectionStateUnsubscribe = null;
    unsubscribe?.();
    connection.close();
  }

  private forceRealtimeReconnect(): void {
    if (this.closed) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.connection) this.detachRealtimeConnection(this.connection);
    this.scheduleRealtimeReconnect(0);
  }

  private scheduleRealtimeReconnect(delayOverride?: number): void {
    if (this.closed || this.reconnectTimer || this.reconnectPromise) return;
    const backoff = Math.min(30_000, 1_000 * (2 ** Math.min(this.reconnectAttempt, 5)));
    const delay = delayOverride ?? backoff;
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.reconnectRealtime();
    }, delay);
  }

  private async reconnectRealtime(): Promise<void> {
    if (this.closed || this.connection?.isConnected || this.reconnectPromise) return;
    const reconnect = (async () => {
      try {
        await this.openRealtimeConnection(true);
      } catch (error) {
        console.warn('[Dice Roll Together] Supabase player transport reconnect failed; retrying:', error);
      }
    })();
    this.reconnectPromise = reconnect;
    try { await reconnect; }
    finally {
      if (this.reconnectPromise === reconnect) this.reconnectPromise = null;
      if (!this.closed && !this.connection?.isConnected) this.scheduleRealtimeReconnect();
    }
  }

  get readyStateValue(): number { return this.state; }
  get readyState(): number { return this.state; }
  addEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void { this.target.addEventListener(type, callback, options); }
  removeEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void { this.target.removeEventListener(type, callback, options); }
  dispatchEvent(event: Event): boolean { return this.target.dispatchEvent(event); }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    if (this.state !== WebSocket.OPEN || typeof data !== 'string') throw new Error('Supabase session transport is not open or the message is unsupported.');
    let message: unknown;
    try { message = JSON.parse(data); } catch { throw new Error('Player protocol message must be valid JSON.'); }
    if (!isRecord(message) || message.protocol !== 1 || typeof message.type !== 'string' || typeof message.messageId !== 'string' || !isRecord(message.payload)) {
      throw new Error('Player protocol envelope is invalid.');
    }
    if (!PLAYER_MESSAGE_TYPES.has(message.type)) throw new Error('This message type is not permitted from a player.');
    if (message.type === 'session.join' && message.payload.sessionCode !== this.invite.sessionCode) throw new Error('The session code does not match this invitation.');
    void encryptRoomPayload(this.invite.roomSecret, this.invite.roomId, message)
      .then(async (encrypted) => {
        if (!this.outboxStore) {
          await this.client.sendPlayerMessage(this.invite, message.messageId as string, message.type as string, encrypted);
          return;
        }
        await this.outboxStore.enqueueSupabasePlayerOutbox({
          roomId: this.invite.roomId,
          messageId: message.messageId as string,
          messageType: message.type as string,
          senderUserId: this.client.userId,
          payload: encrypted,
          createdAt: Date.now(),
        });
        // Before GM approval, only admission handshakes may leave the durable
        // local queue. Normal player actions wait until session.approved arrives.
        await this.flushPendingPlayerOutbox(!this.sessionApproved);
      })
      .catch((error) => {
        this.dispatch(new MessageEvent('message', { data: JSON.stringify({ protocol: 1, type: 'request.rejected', messageId: globalThis.crypto.randomUUID(), sentAt: Date.now(), payload: { requestId: message.messageId, reason: error instanceof Error ? error.message : 'The player request could not be stored locally.' } }) }));
      });
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return;
    this.closed = true;
    this.state = WebSocket.CLOSED;
    if (this.authRefreshTimer) clearInterval(this.authRefreshTimer);
    if (this.playerOutboxRetryTimer) clearInterval(this.playerOutboxRetryTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.authRefreshTimer = null;
    this.playerOutboxRetryTimer = null;
    this.reconnectTimer = null;
    this.detachLifecycleListeners();
    if (this.connection) this.detachRealtimeConnection(this.connection);
    this.dispatch(new CloseEvent('close', { code, reason, wasClean: code === 1000 }));
  }

  async flushPendingPlayerOutbox(handshakeOnly = !this.sessionApproved): Promise<void> {
    if (!this.outboxStore || this.closed) return;

    // Foreground roll requests must not sit behind stale Rest/profile work.
    // The two queues remain FIFO independently, and the durable message IDs
    // keep retries idempotent.
    const flushRolls = this.playerRollOutboxFlush.then(async () => {
      const pending = this.outboxStore!.listSupabasePlayerOutbox(this.invite.roomId, this.client.userId)
        .filter((item) => !handshakeOnly || item.messageType === 'session.join' || item.messageType === 'session.resume')
        .filter((item) => isInteractiveRollMessageType(item.messageType))
        .sort((a, b) => a.createdAt - b.createdAt);
      for (const item of pending) {
        if (this.closed) break;
        if (this.playerOutboxInFlight.has(item.messageId)) continue;
        this.playerOutboxInFlight.add(item.messageId);
        try {
          await this.client.sendPlayerMessage(this.invite, item.messageId, item.messageType, item.payload);
          await this.outboxStore!.removeSupabasePlayerOutboxItem(item.roomId, item.messageId);
        } catch (error) {
          await this.outboxStore!.recordSupabasePlayerOutboxFailure(item.roomId, item.messageId, error instanceof Error ? error.message : String(error));
          // Preserve the order of dice rolls: a later roll must not overtake a
          // prior roll whose durable send has not succeeded yet.
          break;
        } finally {
          this.playerOutboxInFlight.delete(item.messageId);
        }
      }
    });

    const flushBackground = this.playerOutboxFlush.then(async () => {
      const pending = this.outboxStore!.listSupabasePlayerOutbox(this.invite.roomId, this.client.userId)
        .filter((item) => !handshakeOnly || item.messageType === 'session.join' || item.messageType === 'session.resume')
        .filter((item) => !isInteractiveRollMessageType(item.messageType))
        .sort((a, b) => a.createdAt - b.createdAt);
      for (const item of pending) {
        if (this.closed) break;
        if (this.playerOutboxInFlight.has(item.messageId)) continue;
        this.playerOutboxInFlight.add(item.messageId);
        try {
          await this.client.sendPlayerMessage(this.invite, item.messageId, item.messageType, item.payload);
          await this.outboxStore!.removeSupabasePlayerOutboxItem(item.roomId, item.messageId);
        } catch (error) {
          await this.outboxStore!.recordSupabasePlayerOutboxFailure(item.roomId, item.messageId, error instanceof Error ? error.message : String(error));
          if (item.messageType === 'template.package.request') {
            const permanent = permanentTemplatePackageRequestFailure(error);
            if (permanent) {
              // A schema/validation 4xx cannot recover by retrying every two seconds.
              // Remove only this rejected download request and reject its pending UI promise.
              await this.outboxStore!.removeSupabasePlayerOutboxItem(item.roomId, item.messageId);
              this.dispatch(new MessageEvent('message', { data: JSON.stringify({
                protocol: 1, type: 'request.rejected', messageId: globalThis.crypto.randomUUID(), sentAt: Date.now(),
                payload: { requestId: item.messageId, reason: permanent.reason, code: permanent.code },
              }) }));
            }
          }
          // A failed background Rest/profile item must not block the roll lane.
          // Keep FIFO within this background lane for dependent operations.
          break;
        } finally {
          this.playerOutboxInFlight.delete(item.messageId);
        }
      }
    });

    this.playerRollOutboxFlush = flushRolls.catch(() => undefined);
    this.playerOutboxFlush = flushBackground.catch(() => undefined);
    await Promise.all([flushRolls, flushBackground]);
  }

  getHistoryMessages(): string[] {
    const output: string[] = [];
    for (const item of this.history) {
      if (item.eventType === 'roll') {
        output.push(JSON.stringify({ protocol: 1, type: 'roll.result', messageId: item.eventId, sentAt: Date.parse(item.createdAt) || Date.now(), payload: { entry: item.payload, replayed: true } }));
      } else if (item.eventType === 'rest') {
        output.push(JSON.stringify({ protocol: 1, type: 'rest.committed', messageId: item.eventId, sentAt: Date.parse(item.createdAt) || Date.now(), payload: { requestId: (item.payload as Record<string, unknown>)?.requestId ?? globalThis.crypto.randomUUID(), committed: { entry: item.payload, result: { receipt: (item.payload as Record<string, unknown>)?.receipt, calculation: (item.payload as Record<string, unknown>)?.calculation, replayed: true } } } }));
      }
    }
    return output;
  }

  private async refreshAuth(): Promise<void> {
    if (this.closed) return;
    try {
      const previous = this.client.currentSession;
      // Refresh only when the JWT is near expiry. Do not replace a temporarily
      // unreachable player's anonymous identity: invite membership is bound to it.
      const session = !previous
        ? await this.client.ensureAnonymousSession()
        : previous.expiresAt <= Date.now() + 60_000
          ? await this.client.refreshSession()
          : previous;
      if (session.accessToken !== previous?.accessToken && this.connection?.isConnected) this.connection.updateAccessToken(session.accessToken);
      if (!this.connection?.isConnected) this.scheduleRealtimeReconnect(0);
    } catch (error) {
      console.warn('[Dice Roll Together] Supabase player authentication refresh failed; preserving the session identity and retrying:', error);
      if (this.connection) this.detachRealtimeConnection(this.connection);
      this.scheduleRealtimeReconnect();
    }
  }

  private async handleGmMessage(message: Record<string, unknown>): Promise<void> {
    if (this.closed || message.sender_user_id !== this.invite.gmUserId) return;
    const recipient = message.recipient_user_id;
    if (recipient !== null && recipient !== undefined && recipient !== this.client.userId) return;
    let decoded: unknown;
    try { decoded = await decryptRoomPayload(this.invite.roomSecret, this.invite.roomId, message.payload); }
    catch { return; }
    if (!isRecord(decoded)) return;
    if (typeof decoded.type === 'string') {
      if (decoded.type === 'transport.close') { this.close(1000, 'GM ended the connection'); return; }
      if (decoded.type === 'session.approved') {
        this.sessionApproved = true;
        this.pendingApprovalMessage = decoded;
        try {
          if (!this.connection) throw new Error('Supabase Realtime is not connected.');
          if (!this.eventsSubscribed) {
            await this.connection.joinPrivateBroadcast(`drt:${this.invite.roomId}:events`, (payload) => { void this.handleGmMessage(payload); });
            this.eventsSubscribed = true;
          }
          if (!this.historyLoaded) {
            // Subscribe first, then read the durable event table. Client event IDs
            // deduplicate anything observed by both paths during this handoff.
            this.history = await this.client.listRoomEvents(this.invite);
            this.historyLoaded = true;
          }
        } catch (error) {
          this.dispatch(new MessageEvent('message', { data: JSON.stringify({
            protocol: 1, type: 'request.rejected', messageId: globalThis.crypto.randomUUID(), sentAt: Date.now(),
            payload: { reason: error instanceof Error ? error.message : 'Could not load the approved session history.' },
          }) }));
          // Keep the approval envelope until a fresh control/events subscription
          // succeeds. This also handles a failed history request when the TCP
          // socket still reports OPEN and therefore emits no close event.
          if (this.connection) this.detachRealtimeConnection(this.connection);
          this.scheduleRealtimeReconnect();
          return;
        }
        this.dispatch(new MessageEvent('message', { data: JSON.stringify(decoded) }));
        this.pendingApprovalMessage = null;
        for (const historyMessage of this.getHistoryMessages()) {
          this.dispatch(new MessageEvent('message', { data: historyMessage }));
        }
        void this.flushPendingPlayerOutbox().catch(() => undefined);
        return;
      }
      this.dispatch(new MessageEvent('message', { data: JSON.stringify(decoded) }));
      return;
    }
    // Durable Roll/Rest events contain the event entry itself, not a SessionPeer
    // protocol envelope. Rebuild the same envelope used by the live host path.
    const eventType = message.message_type;
    if (eventType === 'roll') {
      this.dispatch(new MessageEvent('message', { data: JSON.stringify({
        protocol: 1, type: 'roll.result', messageId: String(message.message_id ?? globalThis.crypto.randomUUID()),
        sentAt: Date.now(), payload: { entry: decoded },
      }) }));
    } else if (eventType === 'rest') {
      const entry = decoded as Record<string, unknown>;
      this.dispatch(new MessageEvent('message', { data: JSON.stringify({
        protocol: 1, type: 'rest.committed', messageId: String(message.message_id ?? globalThis.crypto.randomUUID()),
        sentAt: Date.now(), payload: { requestId: entry.requestId ?? globalThis.crypto.randomUUID(), committed: {
          entry, result: { receipt: entry.receipt, calculation: entry.calculation, replayed: true },
        } },
      }) }));
    }
  }

  private dispatch(event: Event): void {
    this.target.dispatchEvent(event);
    if (event.type === 'open') this.onopen?.(event);
    else if (event.type === 'error') this.onerror?.(event);
    else if (event.type === 'close') this.onclose?.(event as CloseEvent);
    else if (event.type === 'message') this.onmessage?.(event as MessageEvent);
  }
}

export function makeSupabaseRoomInviteUri(invite: SupabaseRoomInvite): string {
  const bytes = new TextEncoder().encode(encodeSupabaseInvite(invite));
  return `obsidian://dice-roll-together?invite=${base64UrlEncode(bytes)}`;
}

export function isSupabaseRoomInvite(value: unknown): value is SupabaseRoomInvite {
  if (!isRecord(value)) return false;
  try { parseSupabaseInvite(JSON.stringify(value)); return true; } catch { return false; }
}
