import { sha256Hex, secureRandomBytes as randomBytes, secureRandomUUID as randomUUID, toHex } from '../platform/portableCrypto.ts';
import type { Language } from '../i18n.ts';
import type { HostStatePersistence, PersistedHostStateV1 } from '../server/persistence.ts';
import type { EncryptedResumeCredentialV1, ResumeCredentialPayload } from '../security/resumeCredentialVault.ts';
import type { EncryptedHostTlsIdentityV1 } from '../security/hostTlsIdentityVault.ts';
import type { EphemeralTlsIdentity } from '../security/ephemeralTlsIdentity.ts';
import { isCampaign, makeCampaign, type Campaign, type CampaignPlayer } from '../campaigns/model.ts';
import { isSharedRollLogEntry, type SharedRollLogEntry } from '../roll-log/model.ts';
import type { EncryptedSupabaseAuthSessionV1, SupabaseAuthSessionPayload } from '../security/supabaseAuthSessionVault.ts';

export interface PersistedSupabasePlayerOutboxItem {
  roomId: string;
  messageId: string;
  messageType: string;
  senderUserId: string;
  payload: { version: 1; iv: string; ciphertext: string };
  createdAt: number;
  attempts: number;
  lastError?: string;
}

export interface PersistedSupabaseOutboxItem {
  roomId: string;
  eventId: string;
  eventType: string;
  visibility: 'public' | 'private' | 'gm';
  recipientUserId: string | null;
  payload: { version: 1; iv: string; ciphertext: string };
  createdAt: number;
  attempts: number;
  lastError?: string;
}

interface PluginDataV7 {
  schemaVersion: 7;
  settings: { language: Language; supabaseUrl: string; supabasePublicKey: string; customRelayUrl: string };
  hostState: unknown | null;
  /** Local-only mapping. Public aliases are random IDs; vault paths never leave this device. */
  characterAliases: Record<string, string>;
  resumeCredential: EncryptedResumeCredentialV1 | null;
  /** GM host certificate/private key encrypted with a GM-local passphrase. */
  hostTlsIdentity: EncryptedHostTlsIdentityV1 | null;
  supabaseAuthSessions: Record<string, EncryptedSupabaseAuthSessionV1>;
  supabaseHostInvites: Record<string, EncryptedSupabaseAuthSessionV1>;
  /** All GM-issued per-player invite tokens, encrypted with the local Supabase vault passphrase. */
  supabaseIssuedInvites: Record<string, EncryptedSupabaseAuthSessionV1>;
  supabaseOutbox: PersistedSupabaseOutboxItem[];
  /** Encrypted player requests waiting for Supabase to durably accept them. */
  supabasePlayerOutbox: PersistedSupabasePlayerOutboxItem[];
  campaigns: Campaign[];
  activeCampaignId: string | null;
}

const DEFAULT_DATA: PluginDataV7 = {
  schemaVersion: 7,
  settings: { language: 'en', supabaseUrl: '', supabasePublicKey: '', customRelayUrl: '' },
  hostState: null,
  characterAliases: {},
  resumeCredential: null,
  hostTlsIdentity: null,
  supabaseAuthSessions: {},
  supabaseHostInvites: {},
  supabaseIssuedInvites: {},
  supabaseOutbox: [],
  supabasePlayerOutbox: [],
  campaigns: [],
  activeCampaignId: null,
};
const MAX_PLUGIN_DATA_BYTES = 16 * 1024 * 1024;


function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Backward-compatibility check for campaign sheet approvals created before the
 * roster-level approval timestamp existed. Preserve an old approval only when
 * the saved host player was already linked to this exact roster entry and the
 * same player still has at least one GM-approved character profile.
 */
function hasLegacyCampaignSheetApproval(hostState: unknown, playerId: string | undefined, campaignPlayerId: string): boolean {
  if (!playerId || !isRecord(hostState) || !Array.isArray(hostState.players) || !isRecord(hostState.verifiedCharacters)) return false;
  const wasLinkedToThisRoster = hostState.players.some((candidate) => isRecord(candidate)
    && candidate.playerId === playerId && candidate.campaignRosterId === campaignPlayerId);
  const approvedProfiles = hostState.verifiedCharacters.approved;
  return wasLinkedToThisRoster && Array.isArray(approvedProfiles)
    && approvedProfiles.some((profile) => isRecord(profile) && profile.ownerPlayerId === playerId);
}

function isCharacterAliasMap(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  if (entries.length > 512) return false;
  const aliases = new Set<string>();
  for (const [localId, publicId] of entries) {
    if (!localId || localId.length > 2048 || typeof publicId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(publicId)
      || aliases.has(publicId)) return false;
    aliases.add(publicId);
  }
  return true;
}

function clone<T>(value: T): T { return structuredClone(value); }

function isEncryptedLegacyVaultRecord(value: unknown, maxCiphertext = 22_000): value is EncryptedSupabaseAuthSessionV1 {
  if (!isRecord(value) || value.version !== 1) return false;
  const encoded = (item: unknown, min: number, max: number): item is string => typeof item === 'string' && item.length >= min && item.length <= max && /^[A-Za-z0-9_-]+$/.test(item);
  return encoded(value.salt, 20, 32) && encoded(value.iv, 16, 24)
    && encoded(value.tag, 20, 24) && encoded(value.ciphertext, 4, maxCiphertext);
}

function isEncryptedResumeCredentialShape(value: unknown): value is EncryptedResumeCredentialV1 {
  return isRecord(value) && value.version === 1
    && typeof value.salt === 'string' && /^[A-Za-z0-9_-]{20,32}$/.test(value.salt)
    && typeof value.iv === 'string' && /^[A-Za-z0-9_-]{16,24}$/.test(value.iv)
    && typeof value.tag === 'string' && /^[A-Za-z0-9_-]{20,24}$/.test(value.tag)
    && typeof value.ciphertext === 'string' && /^[A-Za-z0-9_-]{40,4096}$/.test(value.ciphertext);
}

function isEncryptedHostTlsIdentityShape(value: unknown): value is EncryptedHostTlsIdentityV1 {
  return isRecord(value) && value.version === 1
    && typeof value.salt === 'string' && /^[A-Za-z0-9_-]{20,32}$/.test(value.salt)
    && typeof value.iv === 'string' && /^[A-Za-z0-9_-]{16,24}$/.test(value.iv)
    && typeof value.tag === 'string' && /^[A-Za-z0-9_-]{20,24}$/.test(value.tag)
    && typeof value.ciphertext === 'string' && /^[A-Za-z0-9_-]{40,32768}$/.test(value.ciphertext);
}

function isSupabaseAuthSessionMap(value: unknown): value is Record<string, EncryptedSupabaseAuthSessionV1> {
  if (!isRecord(value) || Object.keys(value).length > 10) return false;
  return Object.entries(value).every(([projectUrl, encrypted]) => projectUrl.length <= 300 && isEncryptedLegacyVaultRecord(encrypted));
}

function isSupabasePlayerOutbox(value: unknown): value is PersistedSupabasePlayerOutboxItem[] {
  if (!Array.isArray(value) || value.length > 100) return false;
  return value.every((item) => isRecord(item)
    && typeof item.roomId === 'string' && /^[0-9a-f-]{36}$/i.test(item.roomId)
    && typeof item.messageId === 'string' && /^[0-9a-f-]{36}$/i.test(item.messageId)
    && typeof item.messageType === 'string' && /^[a-z][a-z0-9.-]{1,79}$/.test(item.messageType)
    && typeof item.senderUserId === 'string' && /^[0-9a-f-]{36}$/i.test(item.senderUserId)
    && isRecord(item.payload) && item.payload.version === 1
    && typeof item.payload.iv === 'string' && item.payload.iv.length >= 16 && item.payload.iv.length <= 32
    && typeof item.payload.ciphertext === 'string' && item.payload.ciphertext.length <= 131072
    && typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
    && Number.isInteger(item.attempts) && item.attempts >= 0 && item.attempts <= 10000
    && (item.lastError === undefined || (typeof item.lastError === 'string' && item.lastError.length <= 240)));
}

function isSupabaseOutbox(value: unknown): value is PersistedSupabaseOutboxItem[] {
  if (!Array.isArray(value) || value.length > 5000) return false;
  return value.every((item) => isRecord(item)
    && typeof item.roomId === 'string' && /^[0-9a-f-]{36}$/i.test(item.roomId)
    && typeof item.eventId === 'string' && /^[0-9a-f-]{36}$/i.test(item.eventId)
    && typeof item.eventType === 'string' && item.eventType.length > 0 && item.eventType.length <= 80
    && (item.visibility === 'public' || item.visibility === 'private' || item.visibility === 'gm')
    && (item.recipientUserId === null || (typeof item.recipientUserId === 'string' && /^[0-9a-f-]{36}$/i.test(item.recipientUserId)))
    && isRecord(item.payload) && item.payload.version === 1 && typeof item.payload.iv === 'string' && item.payload.iv.length <= 32
    && typeof item.payload.ciphertext === 'string' && item.payload.ciphertext.length <= 131072
    && typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
    && Number.isInteger(item.attempts) && item.attempts >= 0 && item.attempts <= 10000
    && (item.lastError === undefined || (typeof item.lastError === 'string' && item.lastError.length <= 240)));
}

/** Serializes settings and GM host state through Obsidian's plugin data store. */
export class PluginDataRepository implements HostStatePersistence {
  private data: PluginDataV7 = clone(DEFAULT_DATA);
  private writeQueue: Promise<void> = Promise.resolve();
  private loaded = false;
  private readonly readData: () => Promise<unknown>;
  private readonly writeData: (data: unknown) => Promise<void>;

  constructor(readData: () => Promise<unknown>, writeData: (data: unknown) => Promise<void>) {
    this.readData = readData;
    this.writeData = writeData;
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    const raw = await this.readData();
    if (raw === null || raw === undefined) {
      this.data = clone(DEFAULT_DATA);
      this.loaded = true;
      return;
    }
    if (!isRecord(raw)) throw new Error('Dice Roll Together plugin data is not a valid object. It was not overwritten.');
    const schemaVersion = raw.schemaVersion;
    if (typeof schemaVersion === 'number' && schemaVersion > 7) {
      throw new Error(`Dice Roll Together data schema ${schemaVersion} is newer than this plugin. Update the plugin before writing host data.`);
    }

    // Migrate the alpha.1-alpha.7 settings-only shape without dropping the language.
    const settingsSource = isRecord(raw.settings) ? raw.settings : raw;
    const language = settingsSource.language === 'pt-BR' ? 'pt-BR' : 'en';
    const supabaseUrl = typeof settingsSource.supabaseUrl === 'string' && settingsSource.supabaseUrl.length <= 300 ? settingsSource.supabaseUrl : '';
    const supabasePublicKey = typeof settingsSource.supabasePublicKey === 'string' && settingsSource.supabasePublicKey.length <= 4096 ? settingsSource.supabasePublicKey : '';
    const customRelayUrl = typeof settingsSource.customRelayUrl === 'string' && settingsSource.customRelayUrl.length <= 300 ? settingsSource.customRelayUrl : ''; 
    const characterAliases = raw.characterAliases === undefined ? {} : raw.characterAliases;
    const resumeCredential = raw.resumeCredential === undefined ? null : raw.resumeCredential;
    const hostTlsIdentity = raw.hostTlsIdentity === undefined ? null : raw.hostTlsIdentity;
    const supabaseAuthSessions = raw.supabaseAuthSessions === undefined ? {} : raw.supabaseAuthSessions;
    const supabaseHostInvites = raw.supabaseHostInvites === undefined ? {} : raw.supabaseHostInvites;
    const supabaseIssuedInvites = raw.supabaseIssuedInvites === undefined ? {} : raw.supabaseIssuedInvites;
    const supabaseOutbox = raw.supabaseOutbox === undefined ? [] : raw.supabaseOutbox;
    const supabasePlayerOutbox = raw.supabasePlayerOutbox === undefined ? [] : raw.supabasePlayerOutbox;
    const campaigns = raw.campaigns === undefined ? [] : raw.campaigns;
    if (!Array.isArray(campaigns) || campaigns.length > 50 || !campaigns.every(isCampaign)) {
      throw new Error('Saved campaign data is invalid or exceeds the 50-campaign limit. It was preserved and will not be overwritten.');
    }
    const activeCampaignId = raw.activeCampaignId === undefined || raw.activeCampaignId === null
      ? null : raw.activeCampaignId;
    if (activeCampaignId !== null && (typeof activeCampaignId !== 'string' || !campaigns.some((item) => item.id === activeCampaignId))) {
      throw new Error('The saved active campaign reference is invalid. Campaign data was preserved and will not be overwritten.');
    }
    if (!isCharacterAliasMap(characterAliases)) {
      throw new Error('Dice Roll Together character alias data is invalid. It was not overwritten.');
    }
    if (resumeCredential !== null && !isEncryptedResumeCredentialShape(resumeCredential)) {
      throw new Error('Saved player reconnection credential is invalid. It was not overwritten.');
    }
    if (hostTlsIdentity !== null && !isEncryptedHostTlsIdentityShape(hostTlsIdentity)) {
      throw new Error('Saved GM host TLS identity is invalid. It was not overwritten.');
    }
    if (!isSupabaseAuthSessionMap(supabaseAuthSessions) || !isSupabaseAuthSessionMap(supabaseHostInvites)
      || !isSupabaseAuthSessionMap(supabaseIssuedInvites) || !isSupabaseOutbox(supabaseOutbox)
      || !isSupabasePlayerOutbox(supabasePlayerOutbox)) {
      throw new Error('Saved Supabase session or event queue data is invalid. It was not overwritten.');
    }
    this.data = {
      schemaVersion: 7,
      settings: { language, supabaseUrl, supabasePublicKey, customRelayUrl },
      hostState: raw.hostState ?? null,
      characterAliases: clone(characterAliases),
      resumeCredential: resumeCredential === null ? null : clone(resumeCredential),
      hostTlsIdentity: hostTlsIdentity === null ? null : clone(hostTlsIdentity),
      supabaseAuthSessions: clone(supabaseAuthSessions),
      supabaseHostInvites: clone(supabaseHostInvites),
      supabaseIssuedInvites: clone(supabaseIssuedInvites),
      supabaseOutbox: clone(supabaseOutbox),
      supabasePlayerOutbox: clone(supabasePlayerOutbox),
      campaigns: clone(campaigns),
      activeCampaignId: activeCampaignId as string | null,
    };
    this.loaded = true;
  }

  getSettings(): { language: Language; supabaseUrl: string; supabasePublicKey: string; customRelayUrl: string } {
    this.requireLoaded();
    return { ...this.data.settings };
  }

  /** Returns a stable random public ID while keeping the real Vault path on this computer. */
  async getOrCreateCharacterAlias(localCharacterId: string): Promise<string> {
    this.requireLoaded();
    if (typeof localCharacterId !== 'string' || localCharacterId.trim().length < 1 || localCharacterId.length > 2048) {
      throw new Error('A valid local Statblock Forge character ID is required.');
    }
    const existing = this.data.characterAliases[localCharacterId];
    if (existing) return existing;
    const candidate = randomUUID();
    await this.update((draft) => {
      if (!draft.characterAliases[localCharacterId]) draft.characterAliases[localCharacterId] = candidate;
    });
    return this.data.characterAliases[localCharacterId]!;
  }

  /** Resolves a host-visible opaque ID back to a local Forge ID without sending the path. */
  getLocalCharacterId(publicCharacterId: string): string | null {
    this.requireLoaded();
    if (typeof publicCharacterId !== 'string') return null;
    return Object.entries(this.data.characterAliases).find(([, alias]) => alias === publicCharacterId)?.[0] ?? null;
  }

  async saveSettings(settings: { language: Language; supabaseUrl?: string; supabasePublicKey?: string; customRelayUrl?: string }): Promise<void> {
    const supabaseUrl = (settings.supabaseUrl ?? '').trim();
    const supabasePublicKey = (settings.supabasePublicKey ?? '').trim();
    const customRelayUrl = (settings.customRelayUrl ?? '').trim();
    if (supabaseUrl.length > 300 || supabasePublicKey.length > 4096 || customRelayUrl.length > 300) throw new Error('A connection setting exceeds its maximum length.');
    await this.update((draft) => { draft.settings = { language: settings.language === 'pt-BR' ? 'pt-BR' : 'en', supabaseUrl, supabasePublicKey, customRelayUrl }; });
  }

  hasSavedResumeCredential(): boolean {
    this.requireLoaded();
    return this.data.resumeCredential !== null;
  }

  async saveResumeCredential(payload: Omit<ResumeCredentialPayload, 'savedAt'>, passphrase: string): Promise<void> {
    this.requireLoaded();
    const { encryptResumeCredential } = await import('../security/resumeCredentialVault.ts');
    const encrypted = await encryptResumeCredential(payload, passphrase);
    await this.update((draft) => { draft.resumeCredential = encrypted; });
  }

  async unlockResumeCredential(passphrase: string): Promise<ResumeCredentialPayload | null> {
    this.requireLoaded();
    if (!this.data.resumeCredential) return null;
    const { decryptResumeCredential } = await import('../security/resumeCredentialVault.ts');
    return decryptResumeCredential(clone(this.data.resumeCredential), passphrase);
  }

  async clearResumeCredential(): Promise<void> {
    await this.update((draft) => { draft.resumeCredential = null; });
  }


  hasSavedSupabaseAuthSession(projectUrl: string): boolean {
    this.requireLoaded();
    return Boolean(this.data.supabaseAuthSessions[projectUrl]);
  }

  async saveSupabaseAuthSession(projectUrl: string, session: Omit<SupabaseAuthSessionPayload, 'projectUrl' | 'savedAt'>, passphrase: string): Promise<void> {
    this.requireLoaded();
    const { encryptSupabaseAuthSession } = await import('../security/supabaseAuthSessionVault.ts');
    const encrypted = await encryptSupabaseAuthSession({ ...session, projectUrl }, passphrase);
    await this.update((draft) => { draft.supabaseAuthSessions[projectUrl] = encrypted; });
  }

  async unlockSupabaseAuthSession(projectUrl: string, passphrase: string): Promise<Omit<SupabaseAuthSessionPayload, 'projectUrl' | 'savedAt'> | null> {
    this.requireLoaded();
    const encrypted = this.data.supabaseAuthSessions[projectUrl];
    if (!encrypted) return null;
    const { decryptSupabaseAuthSession } = await import('../security/supabaseAuthSessionVault.ts');
    const payload = await decryptSupabaseAuthSession(clone(encrypted), projectUrl, passphrase);
    return { accessToken: payload.accessToken, refreshToken: payload.refreshToken, expiresAt: payload.expiresAt, userId: payload.userId };
  }

  async clearSupabaseAuthSession(projectUrl: string): Promise<void> {
    await this.update((draft) => { delete draft.supabaseAuthSessions[projectUrl]; });
  }

  hasSavedSupabaseHostInvite(projectUrl: string): boolean {
    this.requireLoaded();
    return Boolean(this.data.supabaseHostInvites[projectUrl]);
  }

  async saveSupabaseHostInvite(projectUrl: string, invite: unknown, passphrase: string): Promise<void> {
    this.requireLoaded();
    const { encryptSupabaseVaultValue } = await import('../security/supabaseAuthSessionVault.ts');
    const encrypted = await encryptSupabaseVaultValue(projectUrl, 'host-room-invite', invite, passphrase);
    await this.update((draft) => { draft.supabaseHostInvites[projectUrl] = encrypted; });
  }

  async unlockSupabaseHostInvite<T>(projectUrl: string, passphrase: string): Promise<T | null> {
    this.requireLoaded();
    const encrypted = this.data.supabaseHostInvites[projectUrl];
    if (!encrypted) return null;
    const { decryptSupabaseVaultValue } = await import('../security/supabaseAuthSessionVault.ts');
    return decryptSupabaseVaultValue<T>(clone(encrypted), projectUrl, 'host-room-invite', passphrase);
  }

  async clearSupabaseHostInvite(projectUrl: string): Promise<void> {
    await this.update((draft) => { delete draft.supabaseHostInvites[projectUrl]; });
  }

  hasSavedSupabaseIssuedInvites(projectUrl: string): boolean {
    this.requireLoaded();
    return Boolean(this.data.supabaseIssuedInvites[projectUrl]);
  }

  async saveSupabaseIssuedInvites(projectUrl: string, roomId: string, invites: unknown[], passphrase: string): Promise<void> {
    this.requireLoaded();
    if (!/^[0-9a-f-]{36}$/i.test(roomId) || !Array.isArray(invites) || invites.length > 24) {
      throw new Error('The saved player invitation list is invalid or exceeds the 24-invitation limit.');
    }
    for (const invite of invites) {
      if (!isRecord(invite) || invite.roomId !== roomId || invite.provider !== 'supabase'
        || typeof invite.inviteToken !== 'string' || invite.inviteToken.length < 32 || invite.inviteToken.length > 256
        || typeof invite.roomSecret !== 'string' || invite.roomSecret.length < 20 || invite.roomSecret.length > 256
        || typeof invite.gmUserId !== 'string' || !/^[0-9a-f-]{36}$/i.test(invite.gmUserId)
        || typeof invite.createdAt !== 'number' || !Number.isFinite(invite.createdAt)) {
        throw new Error('A player invitation cannot be saved because its room binding or credentials are invalid.');
      }
    }
    const { encryptSupabaseVaultValue } = await import('../security/supabaseAuthSessionVault.ts');
    const encrypted = await encryptSupabaseVaultValue(projectUrl, 'issued-player-invites', { roomId, invites }, passphrase);
    await this.update((draft) => { draft.supabaseIssuedInvites[projectUrl] = encrypted; });
  }

  async unlockSupabaseIssuedInvites<T>(projectUrl: string, roomId: string, passphrase: string): Promise<T[] | null> {
    this.requireLoaded();
    const encrypted = this.data.supabaseIssuedInvites[projectUrl];
    if (!encrypted) return null;
    const { decryptSupabaseVaultValue } = await import('../security/supabaseAuthSessionVault.ts');
    const payload = await decryptSupabaseVaultValue<unknown>(clone(encrypted), projectUrl, 'issued-player-invites', passphrase);
    if (!isRecord(payload) || payload.roomId !== roomId || !Array.isArray(payload.invites) || payload.invites.length > 24) {
      throw new Error('The saved player invitation list does not match the resumed room.');
    }
    return clone(payload.invites) as T[];
  }

  async clearSupabaseIssuedInvites(projectUrl: string): Promise<void> {
    await this.update((draft) => { delete draft.supabaseIssuedInvites[projectUrl]; });
  }

  async enqueueSupabaseOutbox(item: Omit<PersistedSupabaseOutboxItem, 'attempts'>): Promise<void> {
    this.requireLoaded();
    await this.update((draft) => {
      const existing = draft.supabaseOutbox.findIndex((entry) => entry.roomId === item.roomId && entry.eventId === item.eventId);
      const next: PersistedSupabaseOutboxItem = { ...clone(item), attempts: 0 };
      if (existing >= 0) draft.supabaseOutbox[existing] = next;
      else draft.supabaseOutbox.push(next);
      if (draft.supabaseOutbox.length > 5000) throw new Error('The pending cloud-event queue is full. Reconnect to Supabase before creating more shared events.');
    });
  }

  listSupabaseOutbox(roomId?: string): PersistedSupabaseOutboxItem[] {
    this.requireLoaded();
    return this.data.supabaseOutbox.filter((item) => !roomId || item.roomId === roomId).map((item) => clone(item));
  }

  async removeSupabaseOutboxItem(roomId: string, eventId: string): Promise<void> {
    await this.update((draft) => { draft.supabaseOutbox = draft.supabaseOutbox.filter((item) => item.roomId !== roomId || item.eventId !== eventId); });
  }

  async clearSupabaseOutboxForRoom(roomId: string): Promise<void> {
    await this.update((draft) => { draft.supabaseOutbox = draft.supabaseOutbox.filter((item) => item.roomId !== roomId); });
  }

  async recordSupabaseOutboxFailure(roomId: string, eventId: string, error: string): Promise<void> {
    await this.update((draft) => {
      const item = draft.supabaseOutbox.find((entry) => entry.roomId === roomId && entry.eventId === eventId);
      if (item) { item.attempts = Math.min(10000, item.attempts + 1); item.lastError = error.replace(/[\r\n\t]+/g, ' ').slice(0, 240); }
    });
  }

  async enqueueSupabasePlayerOutbox(item: Omit<PersistedSupabasePlayerOutboxItem, 'attempts'>): Promise<void> {
    this.requireLoaded();
    await this.update((draft) => {
      const existing = draft.supabasePlayerOutbox.find((entry) => entry.roomId === item.roomId && entry.messageId === item.messageId);
      if (existing) {
        if (existing.messageType !== item.messageType || existing.senderUserId !== item.senderUserId || JSON.stringify(existing.payload) !== JSON.stringify(item.payload)) {
          throw new Error('A pending player request cannot reuse its message ID with different content.');
        }
        return;
      }
      if (draft.supabasePlayerOutbox.length >= 100) throw new Error('The local pending request queue is full (100 requests). Reconnect to Supabase before sending more actions.');
      // Replace a previous unsubmitted admission handshake with the newest one.
      if (item.messageType === 'session.join' || item.messageType === 'session.resume') {
        draft.supabasePlayerOutbox = draft.supabasePlayerOutbox.filter((entry) => !(entry.roomId === item.roomId && entry.senderUserId === item.senderUserId && (entry.messageType === 'session.join' || entry.messageType === 'session.resume')));
      }
      draft.supabasePlayerOutbox.push({ ...clone(item), attempts: 0 });
    });
  }

  listSupabasePlayerOutbox(roomId?: string, senderUserId?: string): PersistedSupabasePlayerOutboxItem[] {
    this.requireLoaded();
    return this.data.supabasePlayerOutbox.filter((item) => (!roomId || item.roomId === roomId) && (!senderUserId || item.senderUserId === senderUserId)).map((item) => clone(item));
  }

  async removeSupabasePlayerOutboxItem(roomId: string, messageId: string): Promise<void> {
    await this.update((draft) => { draft.supabasePlayerOutbox = draft.supabasePlayerOutbox.filter((item) => item.roomId !== roomId || item.messageId !== messageId); });
  }

  async clearSupabasePlayerOutboxForRoom(roomId: string): Promise<void> {
    await this.update((draft) => { draft.supabasePlayerOutbox = draft.supabasePlayerOutbox.filter((item) => item.roomId !== roomId); });
  }

  async recordSupabasePlayerOutboxFailure(roomId: string, messageId: string, error: string): Promise<void> {
    await this.update((draft) => {
      const item = draft.supabasePlayerOutbox.find((entry) => entry.roomId === roomId && entry.messageId === messageId);
      if (item) { item.attempts = Math.min(10000, item.attempts + 1); item.lastError = error.replace(/[\r\n\t]+/g, ' ').slice(0, 240); }
    });
  }

  getCampaigns(): Campaign[] {
    this.requireLoaded();
    return this.data.campaigns.map((campaign) => clone(campaign));
  }

  getCampaign(campaignId: string): Campaign | null {
    this.requireLoaded();
    const campaign = this.data.campaigns.find((item) => item.id === campaignId);
    return campaign ? clone(campaign) : null;
  }

  getActiveCampaignId(): string | null {
    this.requireLoaded();
    return this.data.activeCampaignId;
  }

  async setActiveCampaignId(campaignId: string | null): Promise<void> {
    this.requireLoaded();
    if (campaignId !== null && !this.data.campaigns.some((item) => item.id === campaignId)) {
      throw new Error('The selected campaign does not exist.');
    }
    await this.update((draft) => { draft.activeCampaignId = campaignId; });
  }

  async createCampaign(name: string): Promise<Campaign> {
    this.requireLoaded();
    if (this.data.campaigns.length >= 50) throw new Error('The GM Vault can store up to 50 campaigns.');
    const campaign = makeCampaign(name);
    await this.update((draft) => { draft.campaigns.push(campaign); draft.activeCampaignId = campaign.id; });
    return clone(campaign);
  }

  async saveCampaign(campaign: Campaign): Promise<void> {
    this.requireLoaded();
    if (!isCampaign(campaign)) throw new Error('Campaign data is invalid.');
    await this.update((draft) => {
      const index = draft.campaigns.findIndex((item) => item.id === campaign.id);
      const saved = { ...clone(campaign), updatedAt: Date.now(), diceLog: campaign.diceLog.slice(-1000) };
      if (index < 0) {
        if (draft.campaigns.length >= 50) throw new Error('The GM Vault can store up to 50 campaigns.');
        draft.campaigns.push(saved);
      } else draft.campaigns[index] = saved;
    });
  }

  async deleteCampaign(campaignId: string): Promise<void> {
    await this.update((draft) => {
      draft.campaigns = draft.campaigns.filter((item) => item.id !== campaignId);
      if (draft.activeCampaignId === campaignId) draft.activeCampaignId = null;
    });
  }

  async appendCampaignRoll(campaignId: string, entry: SharedRollLogEntry): Promise<void> {
    this.requireLoaded();
    if (!isSharedRollLogEntry(entry)) throw new Error('The campaign roll log entry is invalid.');
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (!campaign || campaign.diceLog.some((item) => item.eventId === entry.eventId)) return;
      campaign.diceLog.push(clone(entry));
      if (campaign.diceLog.length > 1000) campaign.diceLog.splice(0, campaign.diceLog.length - 1000);
      campaign.updatedAt = Date.now();
    });
  }

  async addCampaignPlayer(campaignId: string, player: CampaignPlayer): Promise<void> {
    this.requireLoaded();
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (!campaign) throw new Error('The selected campaign no longer exists.');
      const existing = campaign.players.find((item) => item.id === player.id || (player.playerId && item.playerId === player.playerId)
        || item.displayName.toLocaleLowerCase() === player.displayName.toLocaleLowerCase());
      if (existing) {
        existing.displayName = player.displayName;
        if (player.playerId) existing.playerId = player.playerId;
      } else {
        if (campaign.players.length >= 100) throw new Error('A campaign can contain up to 100 players.');
        campaign.players.push(clone(player));
      }
      campaign.updatedAt = Date.now();
    });
  }

  async removeCampaignPlayer(campaignId: string, playerId: string): Promise<void> {
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (campaign) { campaign.players = campaign.players.filter((item) => item.id !== playerId); campaign.updatedAt = Date.now(); }
    });
  }

  async linkCampaignPlayer(campaignId: string, playerId: string, displayName: string, campaignPlayerId?: string): Promise<void> {
    this.requireLoaded();
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (!campaign) return;
      // A campaign entry code carries the stable roster ID, so duplicate display names
      // cannot cause a returning player to be linked to someone else's roster row.
      const existing = (campaignPlayerId ? campaign.players.find((item) => item.id === campaignPlayerId) : undefined)
        ?? campaign.players.find((item) => item.playerId === playerId);
      if (existing) { existing.playerId = playerId; existing.displayName = displayName; campaign.updatedAt = Date.now(); }
    });
  }

  /** Creates the campaign entry secret embedded in the session-specific code. Only its SHA-256 hash is persisted on the GM device. */
  async issueCampaignReturnCode(campaignId: string, campaignPlayerId: string): Promise<string> {
    this.requireLoaded();
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = randomBytes(12);
    const rawCode = Array.from(bytes, (byte) => alphabet[byte & 31]).join('');
    const code = `${rawCode.slice(0, 4)}-${rawCode.slice(4, 8)}-${rawCode.slice(8, 12)}`;
    const hash = sha256Hex(rawCode);
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (!campaign) throw new Error('The selected campaign no longer exists.');
      const player = campaign.players.find((item) => item.id === campaignPlayerId);
      if (!player) throw new Error('The selected campaign player no longer exists.');
      player.returnCodeHash = hash;
      player.returnCodeIssuedAt = Date.now();
      campaign.updatedAt = Date.now();
    });
    return code;
  }

  /** Records that the GM approved a character sheet after this player joined the campaign roster. */
  async markCampaignCharacterApproved(campaignId: string | null, campaignPlayerId: string): Promise<void> {
    this.requireLoaded();
    if (!campaignId) throw new Error('There is no active campaign for this character approval.');
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      const player = campaign?.players.find((item) => item.id === campaignPlayerId);
      if (!player) throw new Error('The campaign player entry could not be found while saving character approval.');
      player.campaignCharacterApprovedAt = Date.now();
      campaign!.updatedAt = Date.now();
    });
  }

  /** Resolves a GM-issued campaign key to its stable roster identity before the session player is admitted. */
  async claimCampaignReturnCode(
    activeCampaignId: string | null, codeValue: string, sessionPlayerId: string, sessionDisplayName: string,
  ): Promise<{ campaignId: string; campaignName: string; campaignPlayerId: string; playerName: string; previousPlayerId: string | null; firstCampaignEntry: boolean }> {
    this.requireLoaded();
    const normalized = codeValue.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(normalized)
      || !/^[0-9a-f-]{36}$/i.test(sessionPlayerId)
      || !sessionDisplayName.trim() || sessionDisplayName.length > 64) {
      throw new Error('The campaign return code or player session identity is invalid.');
    }
    const hash = sha256Hex(normalized);
    let claimed: { campaignId: string; campaignName: string; campaignPlayerId: string; playerName: string; previousPlayerId: string | null; firstCampaignEntry: boolean } | null = null;
    await this.update((draft) => {
      if (!activeCampaignId) throw new Error('The GM is not hosting a campaign right now.');
      const campaign = draft.campaigns.find((item) => item.id === activeCampaignId);
      if (!campaign) throw new Error('The active campaign is no longer available.');
      const matches = campaign.players.filter((item) => item.returnCodeHash === hash);
      if (matches.length !== 1) throw new Error('This return code is invalid or does not belong to the campaign currently being hosted.');
      const player = matches[0]!;
      if (player.campaignCharacterApprovedAt === undefined
        && hasLegacyCampaignSheetApproval(draft.hostState, player.playerId, player.id)) {
        // Migrate prior campaign approvals without treating an ordinary-session
        // approval as sufficient for a first campaign entry.
        player.campaignCharacterApprovedAt = Date.now();
        campaign.updatedAt = Date.now();
      }
      const alreadyLinkedElsewhere = campaign.players.some((item) => item.id !== player.id
        && (item.playerId === sessionPlayerId || (player.playerId !== undefined && item.playerId === player.playerId)));
      if (alreadyLinkedElsewhere) throw new Error('This player identity is already linked to a different campaign roster entry.');
      // Do not overwrite the stable link until the host has durably admitted the player.
      // The previous session ID lets the host reattach to the same player record when
      // the player is reconnecting to the currently-running (or recoverable) session.
      claimed = {
        campaignId: campaign.id,
        campaignName: campaign.name,
        campaignPlayerId: player.id,
        playerName: player.displayName,
        previousPlayerId: player.playerId ?? null,
        // A session-level profile approval from before campaign entry is not a campaign approval.
        // Only a character sheet explicitly approved after joining this roster marks return access.
        firstCampaignEntry: player.campaignCharacterApprovedAt === undefined,
      };
    });
    if (!claimed) throw new Error('The campaign return code could not be claimed.');
    return claimed;
  }

  hasSavedHostTlsIdentity(): boolean {
    this.requireLoaded();
    return this.data.hostTlsIdentity !== null;
  }

  async saveHostTlsIdentity(identity: EphemeralTlsIdentity, passphrase: string): Promise<void> {
    this.requireLoaded();
    const { encryptHostTlsIdentity } = await import('../security/hostTlsIdentityVault.ts');
    const encrypted = await encryptHostTlsIdentity(identity, passphrase);
    await this.update((draft) => { draft.hostTlsIdentity = encrypted; });
  }

  async unlockHostTlsIdentity(passphrase: string): Promise<EphemeralTlsIdentity | null> {
    this.requireLoaded();
    if (!this.data.hostTlsIdentity) return null;
    const { decryptHostTlsIdentity } = await import('../security/hostTlsIdentityVault.ts');
    return decryptHostTlsIdentity(clone(this.data.hostTlsIdentity), passphrase);
  }

  async clearHostTlsIdentity(): Promise<void> {
    await this.update((draft) => { draft.hostTlsIdentity = null; });
  }

  async loadHostState(): Promise<unknown> {
    this.requireLoaded();
    return this.data.hostState === null ? null : clone(this.data.hostState);
  }

  async saveHostState(state: PersistedHostStateV1): Promise<void> {
    this.requireLoaded();
    const cloned = clone(state);
    const serialized = JSON.stringify(cloned);
    const size = new TextEncoder().encode(serialized).length;
    if (size > MAX_PLUGIN_DATA_BYTES) {
      throw new Error(`Host session data is too large to persist (${size} bytes; maximum ${MAX_PLUGIN_DATA_BYTES}). Export or clear old session history.`);
    }
    await this.update((draft) => { draft.hostState = cloned; });
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }

  private async update(mutator: (draft: PluginDataV7) => void): Promise<void> {
    this.requireLoaded();
    const operation = this.writeQueue.then(async () => {
      const draft = clone(this.data);
      mutator(draft);
      const serialized = JSON.stringify(draft);
      if (new TextEncoder().encode(serialized).length > MAX_PLUGIN_DATA_BYTES) {
        throw new Error('Dice Roll Together plugin data exceeds its storage limit.');
      }
      await this.writeData(draft);
      this.data = draft;
    });
    this.writeQueue = operation.catch(() => undefined);
    await operation;
  }

  private requireLoaded(): void {
    if (!this.loaded) throw new Error('Dice Roll Together plugin data has not been loaded.');
  }
}
