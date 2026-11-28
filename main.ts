import { Platform, Plugin, PluginSettingTab, Setting, type App, type WorkspaceLeaf } from 'obsidian';
import { DiceTogetherView, DICE_TOGETHER_VIEW_TYPE } from './src/views/DiceTogetherView.ts';

import {
  getForgeApiCompatibilityIssues,
  isCompatibleForgeApi,
  STATBLOCK_FORGE_PLUGIN_ID,
  type ForgeApiProvider,
  type StatblockForgeRollApiV3,
} from './src/integration/statblock-forge/contracts.ts';
import { t, type Language } from './src/i18n.ts';
import type { LocalSessionServer } from './src/server/localSessionServer.ts';
import { PlayerSessionClient } from './src/client/playerSessionClient.ts';
import { applyRemoteRestCommit } from './src/integration/statblock-forge/remoteRestCommit.ts';
import { compileForgeFormulaForAtlas } from './src/core/formula/atlasCompiler.ts';
import { PluginDataRepository } from './src/storage/pluginDataRepository.ts';
import { probeSupabaseProject } from './src/cloud/supabaseByos.ts';
import { SUPABASE_SETUP_SQL } from './src/cloud/supabaseSetupSql.ts';
import { SupabaseByosClient, SupabasePlayerSocket, SupabaseRoomHostBridge, makeSupabaseRoomInviteUri, parseSupabaseInvite, type SupabaseAuthSession, type SupabaseRoomInvite, type SupabaseSessionStorage, type SupabasePlayerInviteStore } from './src/cloud/supabaseRoomTransport.ts';
import type { EphemeralTlsIdentity } from './src/security/ephemeralTlsIdentity.ts';
import type { PlayerClientEvent } from './src/client/playerSessionClient.ts';
import type { SharedRollLogEntry } from './src/roll-log/model.ts';
import { consumeOwnCustomDicePoolResult } from './src/roll-log/playerDicePoolPresentation.ts';
import type { Campaign } from './src/campaigns/model.ts';
import { encodeCampaignJoinCode, parseCampaignJoinCode, type CampaignJoinTransport } from './src/campaigns/joinCode.ts';
import type { RelayAgentClient, RelayAgentSnapshot } from './src/relay/relayAgentClient.ts';
import type { PlayerRelayConfig } from './src/relay/playerRelayTunnel.ts';
import { loadSelectedTemplateContracts } from './src/integration/statblock-forge/templateSelection.ts';
import { showRollWaitingOverlay } from './src/ui/rollWaitingOverlay.ts';
import { FORGE_GENERIC_ROLL_LINK_FIELD_KEY } from './src/integration/statblock-forge/templateContracts.ts';
import { createMobileHostServerStub } from './src/platform/mobileHostServerStub.ts';

const LEGACY_DICE_TOGETHER_VIEW_TYPE = 'dice-roll-together-workspace';

interface RelayRoomCredentials { relayUrl: string; roomId: string; agentToken: string; playerToken: string; }

interface DiceTogetherSettings {
  language: Language;
  supabaseUrl: string;
  supabasePublicKey: string;
  customRelayUrl: string;
}

const DEFAULT_SETTINGS: DiceTogetherSettings = { language: 'en', supabaseUrl: '', supabasePublicKey: '', customRelayUrl: '' };

function isRollRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function copyTextToClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return; } catch { /* use the Obsidian/Electron-compatible fallback below */ }
  }
  const textarea = document.body.createEl('textarea', { cls: 'drt-clipboard-fallback' });
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('Could not copy the SQL automatically. Open docs/supabase/setup.sql from the plugin source package and copy its contents.');
}

function rolledFormulaFromAtlas(
  raw: unknown,
  fallbackFormula: string,
  requestedAdvantage: 'advantage' | 'disadvantage' | null,
): import('./src/core/formula/types.ts').RolledFormula | null {
  if (!isRollRecord(raw) || typeof raw.formula !== 'string' || !Array.isArray(raw.rolls)
    || !Number.isFinite(raw.total) || !Number.isFinite(raw.modifiers)) return null;
  const rolls = raw.rolls.map((item): import('./src/core/formula/types.ts').RolledDie | null => {
    if (!isRollRecord(item) || typeof item.die !== 'string' || !Number.isFinite(item.value) || !Number.isFinite(item.max)) return null;
    const die: import('./src/core/formula/types.ts').RolledDie = {
      die: item.die, value: Number(item.value), max: Number(item.max),
    };
    for (const flag of ['rerolled', 'exploded', 'dropped', 'success', 'failure', 'negative', 'advantage', 'sharedUnits'] as const) {
      if (item[flag] === true) die[flag] = true;
    }
    if (Number.isFinite(item.min)) die.min = Number(item.min);
    if (typeof item.label === 'string') die.label = item.label.slice(0, 80);
    if (typeof item.name === 'string') die.name = item.name.slice(0, 40);
    if (typeof item.colour === 'string' && /^#[0-9a-f]{6}$/i.test(item.colour)) die.colour = item.colour;
    return die;
  });
  if (rolls.some((item) => item === null)) return null;
  const diceSet = isRollRecord(raw.diceSet) && typeof raw.diceSet.id === 'string' && typeof raw.diceSet.name === 'string'
    ? { id: raw.diceSet.id.slice(0, 128), name: raw.diceSet.name.slice(0, 40) }
    : undefined;
  const advantage = raw.advantage === 'advantage' || raw.advantage === 'disadvantage' ? raw.advantage : undefined;
  const crit = raw.crit === 'high' || raw.crit === 'low' ? raw.crit : null;
  return {
    formula: raw.formula || fallbackFormula,
    rolls: rolls as import('./src/core/formula/types.ts').RolledDie[],
    total: Number(raw.total),
    modifiers: Number(raw.modifiers),
    linear: raw.linear !== false,
    requestedAdvantage,
    ...(diceSet ? { diceSet } : {}),
    crit,
    ...(advantage ? { advantage } : {}),
  };
}

export default class DiceRollTogetherPlugin extends Plugin {
  settings: DiceTogetherSettings = DEFAULT_SETTINGS;
  private hostServer!: LocalSessionServer;
  private readonly mobileRuntime = Platform.isMobile;
  private activeHostCampaignId: string | null = null;
  private playerClient!: PlayerSessionClient;
  private dataRepository!: PluginDataRepository;
  private rememberPlayerConnection = false;
  private resumeCredentialPassphrase: string | null = null;
  private resumeCredentialSaveQueue: Promise<void> = Promise.resolve();
  private relayAgent: RelayAgentClient | null = null;
  private relayRoomCredentials: RelayRoomCredentials | null = null;
  private relayPlayerConnection: PlayerRelayConfig | null = null;
  private supabaseHostBridge: SupabaseRoomHostBridge | null = null;
  private supabaseHostInvite: SupabaseRoomInvite | null = null;
  private supabasePlayerInvite: SupabaseRoomInvite | null = null;
  private supabasePlayerDisplayName = '';
  private readonly supabaseSessions = new Map<string, SupabaseAuthSession>();
  private readonly pendingCustomDicePoolRollIds = new Set<string>();
  private supabaseVaultPassphrase: string | null = null;
  private unlockedSupabaseHostInvite: SupabaseRoomInvite | null = null;

  override async onload(): Promise<void> {
    this.dataRepository = new PluginDataRepository(
      () => this.loadData(),
      (data) => this.saveData(data),
    );
    await this.dataRepository.load();
    this.activeHostCampaignId = this.dataRepository.getActiveCampaignId();
    this.settings = { ...DEFAULT_SETTINGS, ...this.dataRepository.getSettings() };
    this.addSettingTab(new DiceRollTogetherSettingTab(this.app, this));
    this.hostServer = createMobileHostServerStub();
    if (!this.mobileRuntime) await this.initializeDesktopHostServer();
    this.playerClient = new PlayerSessionClient((event) => {
      this.handlePlayerClientEvent(event);
      this.app.workspace.trigger('dice-roll-together:session-state-changed');
    });
    this.playerClient.setRestCommitHandler(async (request, characterName) => {
      const api = this.getForgeApi();
      if (!api) throw new Error('Statblock Forge integration is unavailable on this player computer.');
      const publicCharacterId = request.characterId;
      const localCharacterId = this.dataRepository.getLocalCharacterId(publicCharacterId);
      if (!localCharacterId) throw new Error('The host referenced a character alias that is not mapped to a local Forge character. Re-submit the local Rest profile.');
      const localRequest = {
        ...request,
        characterId: localCharacterId,
        event: { ...request.event, characterId: localCharacterId },
      };
      const applied = await applyRemoteRestCommit(api, localRequest, characterName);
      const updatedProfile = {
        ...applied.updatedProfile,
        characterId: publicCharacterId,
        snapshot: { ...applied.updatedProfile.snapshot, characterId: publicCharacterId },
      };
      return { updatedProfile, updatedSnapshot: applied.updatedSnapshot };
    });
    // Register the legacy type only long enough to migrate saved sidebar layouts.
    this.registerView(LEGACY_DICE_TOGETHER_VIEW_TYPE, (leaf) => this.createView(leaf, LEGACY_DICE_TOGETHER_VIEW_TYPE));
    this.registerView(DICE_TOGETHER_VIEW_TYPE, (leaf) => this.createView(leaf, DICE_TOGETHER_VIEW_TYPE));
    this.addCommand({
      id: 'open-dice-roll-together',
      name: 'Open Dice Roll Together',
      callback: () => { void this.activateView(); },
    });
    this.addRibbonIcon('dice-6', 'Dice Roll Together', () => { void this.activateView(); });

    // Migrate the old sidebar view restored from layouts saved by earlier releases.
    // Only open a new tab automatically when an old sidebar leaf actually existed.
    this.app.workspace.onLayoutReady(() => {
      const legacyLeaves = this.app.workspace.getLeavesOfType(LEGACY_DICE_TOGETHER_VIEW_TYPE);
      if (legacyLeaves.length > 0) {
        this.app.workspace.detachLeavesOfType(LEGACY_DICE_TOGETHER_VIEW_TYPE);
        void this.activateView();
      }
    });
  }

  override onunload(): void {
    // Keep workspace leaves registered in the user's layout. Obsidian restores
    // their position when the plugin is loaded again; detaching here resets it.
    this.playerClient.disconnect();
    void Promise.all([this.resumeCredentialSaveQueue, this.supabaseHostBridge?.stop(false), this.relayAgent?.stop(), this.hostServer.stop({ preserveSessionState: true })]).then(() => this.dataRepository.flush()).catch((error: unknown) => {
      console.error('[Dice Roll Together] Could not finish saving host state during unload:', error);
    });
  }

  private async initializeDesktopHostServer(): Promise<void> {
    const { LocalSessionServer } = await import('./src/server/localSessionServer.ts');
    this.hostServer = new LocalSessionServer((event) => {
      this.app.workspace.trigger('dice-roll-together:session-state-changed');
      // Custom dice-pool results are shown to the GM as well as the requesting
      // player. This is a host-local presentation only: it never broadcasts a
      // private or GM-only result to other players.
      if (event.type === 'roll-created' && event.presentation === 'custom-dice-pool') {
        this.presentCustomDicePoolResult(event.entry);
      }
      if (event.type === 'roll-created' && this.activeHostCampaignId) {
        const campaignId = this.activeHostCampaignId;
        void this.dataRepository.appendCampaignRoll(campaignId, event.entry).then(() => {
          this.app.workspace.trigger('dice-roll-together:session-state-changed');
        }).catch((error: unknown) => {
          console.error('[Dice Roll Together] Could not add roll to campaign log:', error);
          this.app.workspace.trigger('dice-roll-together:notice', error instanceof Error ? error.message : String(error));
        });
      } else if (event.type === 'player-connected' && this.activeHostCampaignId) {
        void this.dataRepository.linkCampaignPlayer(this.activeHostCampaignId, event.player.playerId, event.player.displayName, event.player.campaignRosterId).catch((error: unknown) => {
          console.error('[Dice Roll Together] Could not link player to campaign:', error);
        });
      }
      void this.supabaseHostBridge?.handleHostEvent(event).catch((error: unknown) => {
        console.error('[Dice Roll Together] Could not persist/broadcast a Supabase room event:', error);
        this.app.workspace.trigger('dice-roll-together:notice', error instanceof Error ? error.message : String(error));
      });
    }, this.dataRepository, async (request) => {
      const forgeApi = this.getForgeApi();
      if (!forgeApi?.rollOnAtlas) return null;
      const compiled = compileForgeFormulaForAtlas(request.formula, request.diceSet);
      const atlasResult = await forgeApi.rollOnAtlas({
        formula: compiled.formula,
        ...(request.diceSet ? { diceSet: request.diceSet } : {}),
        characterName: request.characterName,
        fieldLabel: request.fieldLabel,
      });
      if (atlasResult === null) return null;
      const converted = rolledFormulaFromAtlas(atlasResult, request.formula, compiled.requestedAdvantage);
      if (!converted) throw new Error('Atlas completed the roll but returned an incomplete result. The host will not roll it a second time.');
      return converted;
    });
    this.hostServer.setCampaignReturnCodeHandler((playerId, displayName, code) =>
      this.dataRepository.claimCampaignReturnCode(this.activeHostCampaignId, code, playerId, displayName));
    this.hostServer.setCampaignCharacterApprovalHandler((campaignRosterId) =>
      this.dataRepository.markCampaignCharacterApproved(this.activeHostCampaignId, campaignRosterId));
    this.hostServer.setSessionTemplatePackageProvider(async (templateId) => {
      const api = this.getForgeApi();
      if (!api?.exportSessionTemplatePackage) throw new Error('Update Statblock Forge to a build that supports permanent session Template downloads.');
      return api.exportSessionTemplatePackage(templateId);
    });
    try { await this.hostServer.initialize(); }
    catch (error) { console.error('[Dice Roll Together] Could not restore host data:', error); }
  }

  async saveSettings(): Promise<void> {
    await this.dataRepository.saveSettings(this.settings);
    this.app.workspace.trigger('dice-roll-together:settings-changed');
  }

  private createSupabaseSessionStorage(): SupabaseSessionStorage {
    return {
      load: async (projectUrl) => {
        const session = this.supabaseSessions.get(projectUrl);
        if (session) return { ...session };
        if (!this.mobileRuntime && this.dataRepository.hasSavedSupabaseAuthSession(projectUrl)) {
          if (!this.supabaseVaultPassphrase) throw new Error('Unlock the encrypted online identity in Obsidian Settings before reconnecting.');
          const saved = await this.dataRepository.unlockSupabaseAuthSession(projectUrl, this.supabaseVaultPassphrase);
          return saved ? { ...saved } : null;
        }
        return null;
      },
      save: async (projectUrl, session) => {
        this.supabaseSessions.set(projectUrl, { ...session });
        if (!this.mobileRuntime && this.supabaseVaultPassphrase) await this.dataRepository.saveSupabaseAuthSession(projectUrl, session, this.supabaseVaultPassphrase);
      },
      clear: async (projectUrl) => {
        this.supabaseSessions.delete(projectUrl);
        if (!this.mobileRuntime && this.dataRepository.hasSavedSupabaseAuthSession(projectUrl)) await this.dataRepository.clearSupabaseAuthSession(projectUrl);
      },
    };
  }

  private createSupabasePlayerInviteStore(projectUrl: string): SupabasePlayerInviteStore | null {
    if (!this.supabaseVaultPassphrase) return null;
    return {
      load: async (roomId) => {
        const passphrase = this.supabaseVaultPassphrase;
        if (!passphrase) return [];
        return await this.dataRepository.unlockSupabaseIssuedInvites<SupabaseRoomInvite>(projectUrl, roomId, passphrase) ?? [];
      },
      save: async (roomId, invites) => {
        const passphrase = this.supabaseVaultPassphrase;
        if (!passphrase) throw new Error('Unlock the encrypted online identity vault to persist player invitations across GM restarts.');
        await this.dataRepository.saveSupabaseIssuedInvites(projectUrl, roomId, invites, passphrase);
      },
      clear: async () => {
        await this.dataRepository.clearSupabaseIssuedInvites(projectUrl);
      },
    };
  }

  private createSupabaseClient(config?: { projectUrl: string; publishableKey: string }): SupabaseByosClient {
    return new SupabaseByosClient(config ?? {
      projectUrl: this.settings.supabaseUrl,
      publishableKey: this.settings.supabasePublicKey,
    }, this.createSupabaseSessionStorage());
  }

  isSupabaseConfigured(): boolean {
    return this.settings.supabaseUrl.trim().length > 0 && this.settings.supabasePublicKey.trim().length >= 20;
  }

  async unlockSupabaseSessionVault(passphrase: string): Promise<string> {
    if (passphrase.trim().length < 12 || passphrase.length > 256) throw new Error('Use a local passphrase with at least 12 characters.');
    this.supabaseVaultPassphrase = passphrase;
    try {
      if (this.isSupabaseConfigured()) {
        const client = this.createSupabaseClient();
        const session = await client.ensureAnonymousSession();
        const projectOrigin = new URL(this.settings.supabaseUrl.trim()).origin;
        const savedInvite = await this.dataRepository.unlockSupabaseHostInvite<SupabaseRoomInvite>(projectOrigin, passphrase);
        if (savedInvite) {
          const parsed = parseSupabaseInvite(JSON.stringify(savedInvite));
          if (parsed.gmUserId !== session.userId) throw new Error('The saved online room belongs to a different local cloud identity.');
          this.unlockedSupabaseHostInvite = parsed;
        }
        return savedInvite
          ? `Online identity unlocked. A previous GM room can be resumed after selecting its Templates.`
          : `Online identity unlocked and encrypted for ${session.userId.slice(0, 8)}…`;
      }
      return 'Local cloud vault unlocked. Enter a project URL and public key to use it.';
    } catch (error) {
      this.supabaseVaultPassphrase = null;
      this.unlockedSupabaseHostInvite = null;
      throw error;
    }
  }

  forgetSupabaseSessionVault(): void {
    this.supabaseVaultPassphrase = null;
    this.unlockedSupabaseHostInvite = null;
    this.supabaseSessions.clear();
  }

  hasSavedSupabaseHostInvite(): boolean {
    if (!this.isSupabaseConfigured()) return false;
    try { return this.dataRepository.hasSavedSupabaseHostInvite(new URL(this.settings.supabaseUrl.trim()).origin); }
    catch { return false; }
  }

  async createAdditionalSupabaseInvite(): Promise<{ uri: string; inviteToken: string }> {
    if (!this.supabaseHostBridge) throw new Error('Start an online session before creating a player invitation.');
    const invitation = await this.supabaseHostBridge.createPlayerInvitation();
    return { uri: makeSupabaseRoomInviteUri(invitation), inviteToken: invitation.inviteToken };
  }

  async revokeSupabaseInvite(inviteToken: string): Promise<boolean> {
    if (!this.supabaseHostBridge) return false;
    return this.supabaseHostBridge.revokePlayerInvitation(inviteToken);
  }

  getSupabaseRoomInvite(): string | null {
    return this.supabaseHostInvite ? makeSupabaseRoomInviteUri(this.supabaseHostInvite) : null;
  }

  async connectPlayerViaSupabase(inviteText: string, displayName: string, campaignReturnCode?: string): Promise<void> {
    const invite = parseSupabaseInvite(inviteText);
    const client = this.createSupabaseClient({ projectUrl: invite.projectUrl, publishableKey: invite.publishableKey });
    const socket = await SupabasePlayerSocket.create({
      config: client.config,
      invite,
      displayName,
      storage: this.createSupabaseSessionStorage(),
      outboxStore: this.dataRepository,
    });
    try {
      await this.playerClient.connect({
        hostUrl: 'wss://supabase-session.invalid/ws',
        sessionCode: invite.sessionCode,
        displayName,
        ...(campaignReturnCode ? { campaignReturnCode } : {}),
        transport: socket as unknown as WebSocket,
      });
      this.playerClient.restoreCloudHistory(socket.getHistoryMessages());
      this.supabasePlayerInvite = invite;
      this.supabasePlayerDisplayName = displayName;
      this.relayPlayerConnection = null;
    } catch (error) {
      socket.close(1000, 'Join failed');
      throw error;
    }
  }

  async resumePlayerViaSupabase(inviteText: string, resumeToken: string, displayName: string): Promise<void> {
    const invite = parseSupabaseInvite(inviteText);
    const client = this.createSupabaseClient({ projectUrl: invite.projectUrl, publishableKey: invite.publishableKey });
    const socket = await SupabasePlayerSocket.create({
      config: client.config,
      invite,
      displayName,
      storage: this.createSupabaseSessionStorage(),
      outboxStore: this.dataRepository,
    });
    try {
      await this.playerClient.resume('wss://supabase-session.invalid/ws', resumeToken, undefined, socket as unknown as WebSocket);
      this.playerClient.restoreCloudHistory(socket.getHistoryMessages());
      this.supabasePlayerInvite = invite;
      this.supabasePlayerDisplayName = displayName;
    } catch (error) {
      socket.close(1000, 'Resume failed');
      throw error;
    }
  }

  async testSupabaseConnection(): Promise<string> {
    const result = await probeSupabaseProject({
      projectUrl: this.settings.supabaseUrl,
      publishableKey: this.settings.supabasePublicKey,
    });
    if (result.schemaStatus === 'missing') {
      return `Project ${result.projectHost} is reachable, but the Dice Roll Together database schema is not installed (drt_rooms is missing). Copy the setup SQL below, run it once in Supabase SQL Editor, then check again.`;
    }
    if (result.schemaStatus === 'outdated') {
      const found = result.schemaVersion === null ? 'not detected' : `version ${result.schemaVersion}`;
      return `Project ${result.projectHost} is reachable, but the database setup is incomplete or outdated (${found}; version ${result.requiredSchemaVersion} is required). Run the current setup SQL below; it is safe to re-run and preserves existing room history.`;
    }
    return `Connected to ${result.projectHost}. Auth API, Data API and Dice Roll Together database schema v${result.schemaVersion} are ready. Next, enable Anonymous Sign-Ins and disable public Realtime channel access in the Supabase dashboard.`;
  }

  getSupabaseDashboardUrl(section: 'sql/new' | 'auth/providers' = 'sql/new'): string | null {
    try {
      const url = new URL(this.settings.supabaseUrl.trim());
      const match = url.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
      if (!match) return null;
      return `https://supabase.com/dashboard/project/${match[1]}/${section}`;
    } catch { return null; }
  }

  private setResumeCredentialProtection(enabled: boolean, passphrase: string): void {
    this.rememberPlayerConnection = enabled;
    this.resumeCredentialPassphrase = enabled ? passphrase : null;
  }

  private handlePlayerClientEvent(event: PlayerClientEvent): void {
    if (event.type === 'message') {
      if ((event.messageType === 'request.rejected'
        || (event.messageType === 'roll.accepted' && event.payload.visibility === 'gm-only'))
        && typeof event.payload.requestId === 'string') {
        this.pendingCustomDicePoolRollIds.delete(event.payload.requestId);
      } else if (event.messageType === 'roll.result') {
        const entry = consumeOwnCustomDicePoolResult(
          event.payload,
          this.pendingCustomDicePoolRollIds,
          this.playerClient.getSnapshot().playerId,
        );
        if (entry) this.presentCustomDicePoolResult(entry);
      }
      return;
    }
    if (event.type !== 'state') return;
    if (event.snapshot.state !== 'connected') this.pendingCustomDicePoolRollIds.clear();
    if (event.snapshot.state !== 'connected'
      || !this.rememberPlayerConnection || !this.resumeCredentialPassphrase
      || !event.snapshot.hostUrl || !event.snapshot.playerId || !event.snapshot.resumeToken) return;
    const payload = {
      hostUrl: event.snapshot.hostUrl,
      playerId: event.snapshot.playerId,
      resumeToken: event.snapshot.resumeToken,
      ...(event.snapshot.certificateFingerprint ? { certificateFingerprint: event.snapshot.certificateFingerprint } : {}),
    };
    const passphrase = this.resumeCredentialPassphrase;
    this.resumeCredentialSaveQueue = this.resumeCredentialSaveQueue.then(async () => {
      await this.dataRepository.saveResumeCredential(payload, passphrase);
    }).catch((error: unknown) => {
      console.error('[Dice Roll Together] Could not encrypt and save the player reconnection credential:', error);
      this.app.workspace.trigger('dice-roll-together:notice', error instanceof Error ? error.message : String(error));
    });
  }

  private async startHostWithIdentity(port: number, persistent: boolean, passphrase: string, selectedTemplateIds: string[], relay?: RelayRoomCredentials, online?: { enabled: boolean; gmDisplayName: string }, campaignId?: string | null): Promise<void> {
    if (this.mobileRuntime) throw new Error('Hosting is available only in Obsidian Desktop. Mobile devices can join online sessions.');
    const { createEphemeralTlsIdentity } = await import('./src/security/ephemeralTlsIdentity.ts');
    if (relay && online?.enabled) throw new Error('Choose either the optional WSS relay or Supabase online transport, not both.');
    if (online?.enabled && !this.isSupabaseConfigured()) throw new Error('Configure the Supabase Project URL and public key in plugin settings before hosting online.');
    if (online?.enabled && this.hasSavedSupabaseHostInvite() && !this.unlockedSupabaseHostInvite) {
      throw new Error('A previous online room is saved. Unlock the encrypted cloud identity in Obsidian Settings before starting, or explicitly forget the saved identity.');
    }
    const api = this.getForgeApi();
    if (!api) throw new Error('Install Statblock Forge 0.5.14 or newer on the GM computer before hosting a session.');
    if (campaignId) {
      const campaign = this.dataRepository.getCampaign(campaignId);
      if (!campaign) throw new Error('The selected campaign no longer exists.');
      if (campaign.templateIds.length > 0) selectedTemplateIds = [...campaign.templateIds];
      await this.dataRepository.saveCampaign({ ...campaign, templateIds: [...selectedTemplateIds] });
      await this.dataRepository.setActiveCampaignId(campaignId);
    }
    const contracts = await loadSelectedTemplateContracts(api, selectedTemplateIds);
    await this.hostServer.syncTrustedTemplateContracts(contracts);

    let tlsIdentity: EphemeralTlsIdentity;
    if (online?.enabled) {
      // The cloud bridge attaches virtual SessionPeers. Its local HTTPS listener
      // is loopback-only and never exposes a certificate to remote players.
      tlsIdentity = createEphemeralTlsIdentity();
    } else if (persistent) {
      if (this.dataRepository.hasSavedHostTlsIdentity()) {
        const savedIdentity = await this.dataRepository.unlockHostTlsIdentity(passphrase);
        if (!savedIdentity) throw new Error('The saved host TLS identity could not be loaded.');
        tlsIdentity = savedIdentity;
      } else {
        tlsIdentity = createEphemeralTlsIdentity();
        await this.dataRepository.saveHostTlsIdentity(tlsIdentity, passphrase);
      }
    } else {
      tlsIdentity = createEphemeralTlsIdentity();
    }
    await this.hostServer.start({
      port,
      // Cloud/relay transports attach virtual peers to the GM authority; no inbound LAN listener is exposed.
      bindAddress: relay || online?.enabled ? '127.0.0.1' : '0.0.0.0',
      maxPlayers: 8,
      tlsIdentity,
      tlsIdentityPersistent: online?.enabled ? false : persistent,
    });
    this.activeHostCampaignId = campaignId ?? null;
    await this.relayAgent?.stop();
    this.relayAgent = null;
    this.relayRoomCredentials = null;
    if (relay) {
      const localPort = this.hostServer.getSnapshot().port;
      if (localPort === null) {
        await this.hostServer.stop({ preserveSessionState: true });
        throw new Error('The local GM host did not report a listening port for the relay agent.');
      }
      const { RelayAgentClient } = await import('./src/relay/relayAgentClient.ts');
      const agent = new RelayAgentClient({ ...relay, localHostPort: localPort }, () => {
        this.app.workspace.trigger('dice-roll-together:session-state-changed');
      });
      this.relayAgent = agent;
      try {
        await agent.start();
        this.relayRoomCredentials = { ...relay };
      } catch (error) {
        this.relayAgent = null;
        this.relayRoomCredentials = null;
        await this.hostServer.stop({ preserveSessionState: true });
        throw error;
      }
    }
    if (online?.enabled) {
      const sessionCode = this.hostServer.getSnapshot().sessionCode;
      if (!sessionCode) {
        await this.hostServer.stop({ preserveSessionState: true });
        throw new Error('The GM host did not create a session code for Supabase online mode.');
      }
      const bridge = new SupabaseRoomHostBridge(this.createSupabaseClient(), this.hostServer, () => {
        this.app.workspace.trigger('dice-roll-together:session-state-changed');
      }, this.dataRepository, this.createSupabasePlayerInviteStore(new URL(this.settings.supabaseUrl.trim()).origin));
      this.supabaseHostBridge = bridge;
      try {
        if (this.unlockedSupabaseHostInvite && this.unlockedSupabaseHostInvite.projectUrl === this.settings.supabaseUrl.trim()) {
          this.supabaseHostInvite = await bridge.resume(this.unlockedSupabaseHostInvite, sessionCode);
        } else {
          this.supabaseHostInvite = await bridge.start(online.gmDisplayName, sessionCode);
        }
        if (this.supabaseVaultPassphrase) {
          await this.dataRepository.saveSupabaseHostInvite(this.supabaseHostInvite.projectUrl, this.supabaseHostInvite, this.supabaseVaultPassphrase);
        }
        this.unlockedSupabaseHostInvite = this.supabaseHostInvite;
      } catch (error) {
        this.supabaseHostBridge = null;
        this.supabaseHostInvite = null;
        await this.hostServer.stop({ preserveSessionState: true });
        throw error;
      }
    }
  }

  private async issueCampaignJoinCode(campaignId: string, campaignPlayerId: string): Promise<string> {
    const snapshot = this.hostServer.getSnapshot();
    if (!snapshot.running || this.activeHostCampaignId !== campaignId) {
      throw new Error('Start hosting this campaign before generating a player entry code. Each new session needs a fresh code.');
    }
    const campaign = this.dataRepository.getCampaign(campaignId);
    const campaignPlayer = campaign?.players.find((item) => item.id === campaignPlayerId);
    if (!campaign || !campaignPlayer) throw new Error('The selected campaign player no longer exists.');
    let transport: CampaignJoinTransport;

    if (this.supabaseHostBridge?.isConnected) {
      const invitation = await this.createAdditionalSupabaseInvite();
      transport = { mode: 'supabase', invite: parseSupabaseInvite(invitation.uri) };
    } else if (this.relayAgent && this.relayRoomCredentials && snapshot.port && snapshot.sessionCode && snapshot.tlsFingerprint) {
      transport = {
        mode: 'relay',
        relayUrl: this.relayRoomCredentials.relayUrl,
        roomId: this.relayRoomCredentials.roomId,
        playerToken: this.relayRoomCredentials.playerToken,
        hostPort: snapshot.port,
        hostFingerprint: snapshot.tlsFingerprint,
        sessionCode: snapshot.sessionCode,
      };
    } else {
      if (!snapshot.port || !snapshot.sessionCode || !snapshot.tlsFingerprint) {
        throw new Error('The active host has not exposed the complete LAN connection details.');
      }
      const hostUrls = snapshot.addresses
        .filter((item) => item.family === 'IPv4' && item.address !== '127.0.0.1')
        .slice(0, 8)
        .map((item) => `https://${item.address}:${snapshot.port}`);
      if (hostUrls.length === 0) throw new Error('No LAN IPv4 address is available. Use Supabase online or configure a relay before generating a campaign code.');
      transport = { mode: 'lan', hostUrls, sessionCode: snapshot.sessionCode, certificateFingerprint: snapshot.tlsFingerprint };
    }

    const returnCode = await this.dataRepository.issueCampaignReturnCode(campaignId, campaignPlayerId);
    return encodeCampaignJoinCode({ version: 1, returnCode, displayName: campaignPlayer.displayName, transport });
  }

  private async connectPlayerViaCampaignCode(code: string): Promise<void> {
    const payload = parseCampaignJoinCode(code);
    const returnCode = payload.returnCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const { transport, displayName } = payload;
    if (transport.mode === 'supabase') {
      await this.connectPlayerViaSupabase(JSON.stringify(transport.invite), displayName, returnCode);
      return;
    }
    if (this.mobileRuntime) throw new Error('Obsidian Mobile can join through Supabase invitations or Supabase campaign codes. LAN and relay invitations require Desktop.');
    if (transport.mode === 'relay') {
      await this.connectPlayerViaRelay({
        relayUrl: transport.relayUrl,
        roomId: transport.roomId,
        playerToken: transport.playerToken,
        hostPort: transport.hostPort,
        hostFingerprint: transport.hostFingerprint,
        sessionCode: transport.sessionCode,
        displayName,
        campaignReturnCode: returnCode,
      });
      return;
    }
    let lastError: unknown = null;
    for (const hostUrl of transport.hostUrls) {
      try {
        await this.playerClient.connect({
          hostUrl,
          sessionCode: transport.sessionCode,
          displayName,
          certificateFingerprint: transport.certificateFingerprint,
          campaignReturnCode: returnCode,
        });
        this.relayPlayerConnection = null;
        return;
      } catch (error) { lastError = error; }
    }
    throw lastError instanceof Error ? lastError : new Error('Could not connect to the GM using the campaign entry code.');
  }

  private async stopHost(): Promise<void> {
    const stoppedInvite = this.supabaseHostInvite;
    await this.supabaseHostBridge?.stop(true);
    this.supabaseHostBridge = null;
    this.supabaseHostInvite = null;
    if (stoppedInvite) {
      await this.dataRepository.clearSupabaseHostInvite(stoppedInvite.projectUrl);
      this.unlockedSupabaseHostInvite = null;
      await this.dataRepository.clearSupabaseOutboxForRoom(stoppedInvite.roomId);
    }
    await this.relayAgent?.stop();
    this.relayAgent = null;
    this.relayRoomCredentials = null;
    await this.hostServer.stop();
    this.activeHostCampaignId = null;
  }

  private getRelayAgentSnapshot(): RelayAgentSnapshot | null {
    return this.relayAgent?.getSnapshot() ?? null;
  }

  private getRelayRoomCredentials(): RelayRoomCredentials | null {
    return this.relayRoomCredentials ? { ...this.relayRoomCredentials } : null;
  }

  private getRelayPlayerConnection(): PlayerRelayConfig | null {
    return this.relayPlayerConnection ? { ...this.relayPlayerConnection } : null;
  }

  private clearRelayPlayerConnection(): void {
    this.relayPlayerConnection = null;
  }

  private async connectPlayerViaRelay(input: Omit<PlayerRelayConfig, 'hostFingerprint'> & { hostFingerprint: string; sessionCode: string; displayName: string; campaignReturnCode?: string }): Promise<void> {
    if (this.mobileRuntime) throw new Error('Relay connections are available only in Obsidian Desktop. Use the online Supabase invitation on mobile.');
    const { createPlayerRelaySocket } = await import('./src/relay/playerRelayTunnel.ts');
    const transport = await createPlayerRelaySocket({
      relayUrl: input.relayUrl,
      roomId: input.roomId,
      playerToken: input.playerToken,
      hostPort: input.hostPort,
      hostFingerprint: input.hostFingerprint,
    });
    await this.playerClient.connect({
      hostUrl: `wss://127.0.0.1:${input.hostPort}/ws`,
      certificateFingerprint: input.hostFingerprint,
      sessionCode: input.sessionCode,
      displayName: input.displayName,
      ...(input.campaignReturnCode ? { campaignReturnCode: input.campaignReturnCode } : {}),
      transport: transport as unknown as WebSocket,
    });
    this.relayPlayerConnection = {
      relayUrl: input.relayUrl,
      roomId: input.roomId,
      playerToken: input.playerToken,
      hostPort: input.hostPort,
      hostFingerprint: input.hostFingerprint,
    };
  }

  private async resumePlayerViaRelay(input: Omit<PlayerRelayConfig, 'hostFingerprint'> & { hostFingerprint: string; resumeToken: string }): Promise<void> {
    if (this.mobileRuntime) throw new Error('Relay connections are available only in Obsidian Desktop. Use the online Supabase invitation on mobile.');
    const { createPlayerRelaySocket } = await import('./src/relay/playerRelayTunnel.ts');
    const transport = await createPlayerRelaySocket({
      relayUrl: input.relayUrl,
      roomId: input.roomId,
      playerToken: input.playerToken,
      hostPort: input.hostPort,
      hostFingerprint: input.hostFingerprint,
    });
    await this.playerClient.resume(
      `wss://127.0.0.1:${input.hostPort}/ws`,
      input.resumeToken,
      input.hostFingerprint,
      transport as unknown as WebSocket,
    );
    this.relayPlayerConnection = {
      relayUrl: input.relayUrl,
      roomId: input.roomId,
      playerToken: input.playerToken,
      hostPort: input.hostPort,
      hostFingerprint: input.hostFingerprint,
    };
  }

  private async rotateSavedHostTlsIdentity(passphrase: string): Promise<string> {
    if (this.hostServer.running) throw new Error('Stop the GM host before rotating its TLS identity.');
    if (!this.dataRepository.hasSavedHostTlsIdentity()) throw new Error('There is no saved host TLS identity to rotate.');
    // Verify the current passphrase before replacing the only encrypted copy.
    await this.dataRepository.unlockHostTlsIdentity(passphrase);
    const { createEphemeralTlsIdentity } = await import('./src/security/ephemeralTlsIdentity.ts');
    const next = createEphemeralTlsIdentity();
    await this.dataRepository.saveHostTlsIdentity(next, passphrase);
    return next.fingerprint;
  }

  private async resumeSavedConnection(passphrase: string, hostUrlOverride?: string, certificateFingerprintOverride?: string): Promise<void> {
    const credential = await this.dataRepository.unlockResumeCredential(passphrase);
    if (!credential) throw new Error('No encrypted player reconnection credential is saved on this computer.');
    this.setResumeCredentialProtection(true, passphrase);
    await this.playerClient.resume(
      hostUrlOverride?.trim() || credential.hostUrl,
      credential.resumeToken,
      certificateFingerprintOverride?.trim() || credential.certificateFingerprint,
    );
  }

  private async clearSavedResumeCredential(): Promise<void> {
    await this.dataRepository.clearResumeCredential();
    this.setResumeCredentialProtection(false, '');
  }

  private createView(leaf: WorkspaceLeaf, viewType = DICE_TOGETHER_VIEW_TYPE): DiceTogetherView {
    return new DiceTogetherView(leaf, {
      getLanguage: () => this.settings.language,
      isMobile: this.mobileRuntime,
      getCustomRelayUrl: () => this.settings.customRelayUrl,
      saveCustomRelayUrl: async (value) => { this.settings.customRelayUrl = value; await this.saveSettings(); },
      getForgeApi: () => this.getForgeApi(),
      getForgeApiDiagnostic: () => this.getForgeApiDiagnostic(),
      syncTrustedTemplates: async (selectedTemplateIds) => {
        const api = this.getForgeApi();
        if (!api) throw new Error(this.getForgeApiDiagnostic());
        const contracts = await loadSelectedTemplateContracts(api, selectedTemplateIds);
        return this.hostServer.syncTrustedTemplateContracts(contracts);
      },
      getCharacterAlias: (localCharacterId) => this.dataRepository.getOrCreateCharacterAlias(localCharacterId),
      onCustomDicePoolRequest: (requestId) => this.trackCustomDicePoolRequest(requestId),
      hasSavedResumeCredential: () => this.dataRepository.hasSavedResumeCredential(),
      hasSavedHostTlsIdentity: () => this.dataRepository.hasSavedHostTlsIdentity(),
      isSupabaseConfigured: () => this.isSupabaseConfigured(),
      hasSavedSupabaseHostInvite: () => this.hasSavedSupabaseHostInvite(),
      getSupabaseRoomInvite: () => this.getSupabaseRoomInvite(),
      createSupabasePlayerInvite: () => this.createAdditionalSupabaseInvite(),
      revokeSupabasePlayerInvite: (inviteToken) => this.revokeSupabaseInvite(inviteToken),
      getPendingRestOperations: () => this.hostServer.getPendingRestOperations(),
      retryPendingRestDeliveries: () => this.hostServer.retryPendingRestDeliveries(),
      getSupabaseOutboxStatus: () => {
        const invite = this.supabaseHostBridge?.getInvitation() ?? this.supabaseHostInvite ?? this.unlockedSupabaseHostInvite;
        const items = invite ? this.dataRepository.listSupabaseOutbox(invite.roomId) : [];
        const oldest = items.reduce<number | null>((value, item) => value === null ? item.createdAt : Math.min(value, item.createdAt), null);
        const lastError = [...items].sort((a, b) => b.createdAt - a.createdAt).find((item) => item.lastError)?.lastError ?? null;
        return {
          roomActive: Boolean(this.supabaseHostBridge && invite),
          transportConnected: this.supabaseHostBridge?.isConnected ?? false,
          pending: items.length,
          failed: items.filter((item) => item.attempts > 0).length,
          oldestCreatedAt: oldest,
          lastError,
        };
      },
      retrySupabaseOutbox: async () => {
        if (!this.supabaseHostBridge) throw new Error('The online room is not active. Resume the GM room before retrying cloud synchronization.');
        await this.supabaseHostBridge.flushPendingOutbox();
      },
      startHost: (port, persistent, passphrase, selectedTemplateIds, relay, online, campaignId) => this.startHostWithIdentity(port, persistent, passphrase, selectedTemplateIds, relay, online, campaignId),
      getCampaigns: () => this.dataRepository.getCampaigns(),
      getActiveCampaignId: () => this.dataRepository.getActiveCampaignId(),
      setActiveCampaignId: (campaignId) => this.dataRepository.setActiveCampaignId(campaignId),
      createCampaign: (name) => this.dataRepository.createCampaign(name),
      saveCampaign: (campaign: Campaign) => this.dataRepository.saveCampaign(campaign),
      deleteCampaign: (campaignId) => this.dataRepository.deleteCampaign(campaignId),
      addCampaignPlayer: (campaignId, player) => this.dataRepository.addCampaignPlayer(campaignId, player),
      removeCampaignPlayer: (campaignId, playerId) => this.dataRepository.removeCampaignPlayer(campaignId, playerId),
      issueCampaignReturnCode: (campaignId, playerEntryId) => this.issueCampaignJoinCode(campaignId, playerEntryId),
      connectViaCampaignCode: (code) => this.connectPlayerViaCampaignCode(code),
      connectViaSupabase: (inviteText, displayName) => this.connectPlayerViaSupabase(inviteText, displayName),
      resumeViaSupabase: (inviteText, resumeToken, displayName) => this.resumePlayerViaSupabase(inviteText, resumeToken, displayName),
      stopHost: () => this.stopHost(),
      getRelayAgentSnapshot: () => this.getRelayAgentSnapshot(),
      getRelayRoomCredentials: () => this.getRelayRoomCredentials(),
      getRelayPlayerConnection: () => this.getRelayPlayerConnection(),
      clearRelayPlayerConnection: () => this.clearRelayPlayerConnection(),
      connectViaRelay: (input) => this.connectPlayerViaRelay(input),
      resumeViaRelay: (input) => this.resumePlayerViaRelay(input),
      rotateHostTlsIdentity: (passphrase) => this.rotateSavedHostTlsIdentity(passphrase),
      resumeSavedConnection: (passphrase) => this.resumeSavedConnection(passphrase),
      clearSavedResumeCredential: () => this.clearSavedResumeCredential(),
      setResumeCredentialProtection: (enabled, passphrase) => this.setResumeCredentialProtection(enabled, passphrase),
      hostServer: this.hostServer,
      playerClient: this.playerClient,
      notify: (message) => this.app.workspace.trigger('dice-roll-together:notice', message),
    }, viewType);
  }
  /** Returns whether this DRT instance can receive a Forge roll right now. */
  canAcceptForgeDiceRoll(): boolean {
    const player = this.playerClient?.getSnapshot();
    return (player?.state === 'connected' && player.role === 'player')
      || this.hostServer?.getSnapshot().running === true;
  }

  /** Public Forge bridge: player rolls are sent by Template identity and character values only; the GM owns the executable Template and Dice Set. */
  async handleForgeDiceFieldRoll(request: { characterPath: string; fieldKey: string; formula: string; fieldLabel?: string; forceLinkFormula?: boolean; prependTemplateDefaultDice?: boolean; requestedAdvantage?: 'advantage' | 'disadvantage' }): Promise<boolean> {
    const characterPath = typeof request?.characterPath === 'string' ? request.characterPath.trim() : '';
    const fieldKey = typeof request?.fieldKey === 'string' ? request.fieldKey.trim() : '';
    const linkFormula = typeof request?.formula === 'string' ? request.formula.trim() : '';
    const requestedFieldLabel = typeof request?.fieldLabel === 'string' ? request.fieldLabel.trim().slice(0, 80) : '';
    const forceLinkFormula = request?.forceLinkFormula === true;
    const prependTemplateDefaultDice = request?.prependTemplateDefaultDice === true;
    const requestedAdvantage = request?.requestedAdvantage;
    if ((request?.forceLinkFormula !== undefined && typeof request.forceLinkFormula !== 'boolean')
      || (request?.prependTemplateDefaultDice !== undefined && typeof request.prependTemplateDefaultDice !== 'boolean')
      || (prependTemplateDefaultDice && !forceLinkFormula)
      || (requestedAdvantage !== undefined && requestedAdvantage !== 'advantage' && requestedAdvantage !== 'disadvantage')) return false;
    if (!characterPath || characterPath.length > 2048 || characterPath.startsWith('template-preview:')
      || !fieldKey || fieldKey.length > 100 || !linkFormula || linkFormula.length > 500) return false;
    const playerState = this.playerClient.getSnapshot();
    const playerConnected = playerState.state === 'connected' && playerState.role === 'player';
    const hostRunning = this.hostServer.getSnapshot().running;
    if (!playerConnected && !hostRunning) return false;

    const api = this.getForgeApi();
    if (!api) throw new Error('Statblock Forge must be active to roll directly from its character sheet.');

    const closeWaiting = playerConnected ? showRollWaitingOverlay(
      t('Waiting for the GM…', this.settings.language),
      t('Your roll was sent to the GM. The result will appear automatically. Please do not click again.', this.settings.language),
    ) : null;
    try {
    // All player-originated Forge rolls use the lightweight Template identity.
    // This removes the player's local Dice Set JSON from the execution path:
    // the host validates the Template ID against its session allowlist and uses
    // its own trusted formula + Set Dice. Add to Next Roll sends the already
    // composed link formula; ordinary formula-backed Dice Fields send values
    // only, allowing the host to execute the GM-authoritative formula.
    if (playerConnected && api.readCharacterTemplateIdentity) {
      const [identity, characters] = await Promise.all([
        api.readCharacterTemplateIdentity(characterPath), api.listCharacters(),
      ]);
      if (!identity) throw new Error('The selected Forge statblock is no longer available or has no valid Template link.');
      const character = characters.find((item) => item.id === characterPath);
      if (!character) throw new Error('Could not identify the character for this Forge statblock.');
      const characterId = await this.dataRepository.getOrCreateCharacterAlias(characterPath);
      if (!forceLinkFormula) {
        const prepared = await api.prepareDiceFieldRoll(characterPath, fieldKey);
        if (prepared) {
          if (prepared.fieldKey !== fieldKey || prepared.templateId !== identity.templateId) {
            throw new Error('The character or Template changed while preparing the roll. Refresh the statblock and try again.');
          }
          const entry = await this.playerClient.requestVerifiedDiceFieldRollAndWait({
            characterId, characterName: character.name, fieldKey, sourceRevision: identity.revision,
            templateId: identity.templateId, referenceValues: prepared.referenceValues, visibility: 'public',
            ...(requestedAdvantage ? { requestedAdvantage } : {}),
          });
          if (!entry) throw new Error('The GM accepted the roll without returning a player-visible result.');
          this.presentForgeDiceRollResult(api, characterPath, character.name, prepared.label, entry);
          return true;
        }
      }
      const fieldLabel = requestedFieldLabel || (fieldKey === FORGE_GENERIC_ROLL_LINK_FIELD_KEY ? 'Statblock roll' : fieldKey);
      const entry = await this.playerClient.requestVerifiedDiceFieldRollAndWait({
        characterId, characterName: character.name, fieldKey,
        sourceRevision: identity.revision, templateId: identity.templateId,
        referenceValues: {}, visibility: 'public', linkFormula, linkLabel: fieldLabel,
        ...(prependTemplateDefaultDice ? { prependTemplateDefaultDice: true } : {}),
        ...(requestedAdvantage ? { requestedAdvantage } : {}),
      });
      if (!entry) throw new Error('The GM accepted the roll without returning a player-visible result.');
      this.presentForgeDiceRollResult(api, characterPath, character.name, fieldLabel, entry);
      return true;
    }

    const [snapshot, characters] = await Promise.all([api.readCharacter(characterPath), api.listCharacters()]);
    if (!snapshot) throw new Error('The selected Forge statblock is no longer available.');
    const contract = await api.getTemplateRollContract(snapshot.templateId);
    if (!contract || contract.templateId !== snapshot.templateId || contract.fingerprint !== snapshot.templateFingerprint
      || (fieldKey !== FORGE_GENERIC_ROLL_LINK_FIELD_KEY && !contract.fieldKeys.includes(fieldKey))) {
      throw new Error('The character or Template changed, or the clicked Field is not in the selected Template. Refresh the statblock and try again.');
    }
    const character = characters.find((item) => item.id === characterPath);
    if (!character) throw new Error('Could not identify the character for this Forge statblock.');
    const characterId = await this.dataRepository.getOrCreateCharacterAlias(characterPath);
    const requestId = globalThis.crypto.randomUUID();
    const diceField = contract.diceFields.find((item) => item.fieldKey === fieldKey);

    if (diceField && !forceLinkFormula) {
      const prepared = await api.prepareDiceFieldRoll(characterPath, fieldKey);
      if (!prepared || prepared.fieldKey !== fieldKey || prepared.templateId !== contract.templateId) {
        throw new Error('The character or Template changed while preparing the roll. Refresh the statblock and try again.');
      }
      if (playerConnected) {
        const entry = await this.playerClient.requestVerifiedDiceFieldRollAndWait({
          characterId, characterName: character.name, fieldKey, sourceRevision: snapshot.revision,
          templateId: prepared.templateId, ...(prepared.templateFingerprint ? { templateFingerprint: prepared.templateFingerprint } : {}),
          referenceValues: prepared.referenceValues, visibility: 'public',
          ...(requestedAdvantage ? { requestedAdvantage } : {}),
        });
        if (!entry) throw new Error('The GM accepted the roll without returning a player-visible result.');
        this.presentForgeDiceRollResult(api, characterPath, character.name, prepared.label, entry);
        return true;
      }
      await this.hostServer.rollDiceFieldAsGM({
        requestId, characterId, characterName: character.name, fieldKey,
        templateId: prepared.templateId, templateFingerprint: contract.fingerprint,
        referenceValues: prepared.referenceValues, localCharacterPath: characterPath,
        ...(requestedAdvantage ? { requestedAdvantage } : {}),
      });
      new Notice(`${t('Published to the session:', this.settings.language)} “${prepared.label}”.`);
      return true;
    }

    // The actual link formula is supplied by Forge's renderer (for example, a
    // Dice Field value without a Dice Formula, inline text notation or +bonus).
    // The GM host validates it with DRT's bounded formula grammar and uses only
    // the Dice Set belonging to the GM-selected, fingerprint-matched Template.
    const field = contract.fields.find((item) => item.key === fieldKey);
    const fieldLabel = typeof field?.label === 'string' && field.label.trim()
      ? field.label.trim()
      : requestedFieldLabel || (fieldKey === FORGE_GENERIC_ROLL_LINK_FIELD_KEY ? 'Statblock roll' : fieldKey);
    if (playerConnected) {
      const entry = await this.playerClient.requestVerifiedDiceFieldRollAndWait({
        characterId, characterName: character.name, fieldKey, sourceRevision: snapshot.revision,
        templateId: contract.templateId, templateFingerprint: contract.fingerprint,
        referenceValues: {}, visibility: 'public', linkFormula, linkLabel: fieldLabel,
        ...(prependTemplateDefaultDice ? { prependTemplateDefaultDice: true } : {}),
        ...(requestedAdvantage ? { requestedAdvantage } : {}),
      });
      if (!entry) throw new Error('The GM accepted the roll without returning a player-visible result.');
      this.presentForgeDiceRollResult(api, characterPath, character.name, fieldLabel, entry);
      return true;
    }
    await this.hostServer.rollForgeLinkAsGM({
      requestId, characterId, characterName: character.name, fieldKey, formula: linkFormula, linkLabel: fieldLabel,
      ...(prependTemplateDefaultDice ? { prependTemplateDefaultDice: true } : {}),
      ...(requestedAdvantage ? { requestedAdvantage } : {}),
      templateId: contract.templateId, templateFingerprint: contract.fingerprint, localCharacterPath: characterPath,
    });
    new Notice(`${t('Published to the session:', this.settings.language)} “${linkFormula}”.`);
    return true;
    } finally {
      closeWaiting?.();
    }
  }

  private trackCustomDicePoolRequest(requestId: string): void {
    if (!requestId) return;
    this.pendingCustomDicePoolRollIds.add(requestId);
    // A disconnected or non-responsive host should never leave unbounded request state.
    while (this.pendingCustomDicePoolRollIds.size > 100) {
      const oldest = this.pendingCustomDicePoolRollIds.values().next().value as string | undefined;
      if (!oldest) break;
      this.pendingCustomDicePoolRollIds.delete(oldest);
    }
  }

  private presentCustomDicePoolResult(entry: SharedRollLogEntry): void {
    const api = this.getForgeApi();
    const localCharacterId = this.dataRepository.getLocalCharacterId(entry.characterId);
    if (api) {
      // A player may roll for a character whose note is not installed on the
      // GM's Vault (for example, before a campaign approval). Forge's shared
      // result modal only needs a stable display source, not an existing file.
      const presentationPath = localCharacterId ?? `dice-roll-together:custom-pool:${entry.eventId}`;
      this.presentForgeDiceRollResult(api, presentationPath, entry.characterName, entry.label, entry);
      return;
    }
    const dice = entry.result.rolls.map((die) => `${die.value}${die.die}`).join(', ');
    new Notice(`${entry.label}: ${entry.result.total}${dice ? ` (${dice})` : ''}`, 10_000);
  }

  private presentForgeDiceRollResult(
    api: StatblockForgeRollApiV3,
    characterPath: string,
    characterName: string,
    fieldLabel: string,
    entry: SharedRollLogEntry,
  ): void {
    const result = entry.result;
    if (api.showDiceRollTogetherResult) {
      try {
        api.showDiceRollTogetherResult({
          characterPath, characterName, playerName: entry.playerName, fieldLabel,
          result: {
            // Reuse the host event identity so the visible result is the same
            // result recorded in the shared log, not a newly-created roll.
            id: entry.eventId,
            timestamp: entry.createdAt,
            formula: result.formula,
            rolls: result.rolls.map((die) => ({ ...die })),
            modifiers: result.modifiers,
            total: result.total,
            ...(result.linear === false ? { linear: false as const } : {}),
            ...(result.crit === 'high' || result.crit === 'low' ? { crit: result.crit } : { crit: null }),
            ...(result.diceSet ? { diceSet: { ...result.diceSet } } : {}),
            ...(result.advantage ? { advantage: result.advantage } : {}),
          },
        });
        return;
      } catch (error) {
        console.error('[Dice Roll Together] Forge could not open the returned roll result:', error);
      }
    }
    const dice = result.rolls.map((die) => `${die.value}${die.die}`).join(', ');
    new Notice(`${fieldLabel}: ${result.total}${dice ? ` (${dice})` : ''}`, 10_000);
  }

  private lastForgeApiDiagnostic = '';

  private resolveForgePlugin(): { plugin: unknown; version: string | null } {
    const pluginManager = this.app.plugins as unknown as {
      plugins?: Record<string, unknown>;
      manifests?: Record<string, { version?: string }>;
      getPlugin?: (id: string) => unknown;
    };
    const registeredPlugin = pluginManager.plugins?.[STATBLOCK_FORGE_PLUGIN_ID];
    let resolvedPlugin: unknown;
    try {
      resolvedPlugin = pluginManager.getPlugin?.(STATBLOCK_FORGE_PLUGIN_ID);
    } catch {
      resolvedPlugin = undefined;
    }
    const plugin = resolvedPlugin && typeof resolvedPlugin === 'object' ? resolvedPlugin : registeredPlugin;
    const manifest = pluginManager.manifests?.[STATBLOCK_FORGE_PLUGIN_ID];
    return {
      plugin,
      version: typeof manifest?.version === 'string' ? manifest.version : null,
    };
  }

  private getForgeApi(): StatblockForgeRollApiV3 | null {
    const resolved = this.resolveForgePlugin();
    const versionLabel = resolved.version ? ` (installed manifest version ${resolved.version})` : '';
    if (!resolved.plugin || typeof resolved.plugin !== 'object') {
      this.lastForgeApiDiagnostic = this.settings.language === 'pt-BR'
        ? (resolved.version
          ? `O Statblock Forge${versionLabel} está instalado, mas não foi carregado. Ative-o em Plugins da comunidade e recarregue o Obsidian.`
          : `O Statblock Forge não foi carregado. Ative o plugin com ID "${STATBLOCK_FORGE_PLUGIN_ID}" e recarregue o Obsidian.`)
        : (resolved.version
          ? `Statblock Forge${versionLabel} is installed but is not currently loaded. Enable it in Community Plugins and reload Obsidian.`
          : `Statblock Forge is not loaded. Enable the plugin with ID "${STATBLOCK_FORGE_PLUGIN_ID}" and reload Obsidian.`);
      return null;
    }
    const provider = resolved.plugin as Partial<ForgeApiProvider>;
    if (typeof provider.getDiceRollTogetherApi !== 'function') {
      this.lastForgeApiDiagnostic = this.settings.language === 'pt-BR'
        ? `O Statblock Forge${versionLabel} está carregado, mas o main.js ativo não expõe getDiceRollTogetherApi(). Recompile/reinstale o Forge 0.7.0 ou superior e recarregue os dois plugins.`
        : `Statblock Forge${versionLabel} is loaded, but its active main.js does not expose getDiceRollTogetherApi(). Rebuild/reinstall Forge 0.7.0 or newer, then reload both plugins.`;
      return null;
    }
    try {
      const api = provider.getDiceRollTogetherApi();
      const issues = getForgeApiCompatibilityIssues(api);
      if (issues.length > 0) {
        this.lastForgeApiDiagnostic = this.settings.language === 'pt-BR'
          ? `O Statblock Forge${versionLabel} foi encontrado, mas sua API do Dice Roll Together é incompatível: ${issues.join(' ')} Recompile/reinstale o Forge 0.7.0 ou superior e recarregue os dois plugins.`
          : `Statblock Forge${versionLabel} was found, but its Dice Roll Together API is incompatible: ${issues.join(' ')} Rebuild/reinstall Forge 0.7.0 or newer and reload both plugins.`;
        return null;
      }
      this.lastForgeApiDiagnostic = '';
      return isCompatibleForgeApi(api) ? api : null;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.lastForgeApiDiagnostic = this.settings.language === 'pt-BR'
        ? `O Statblock Forge${versionLabel} foi encontrado, mas getDiceRollTogetherApi() falhou: ${detail}`
        : `Statblock Forge${versionLabel} was found, but getDiceRollTogetherApi() failed: ${detail}`;
      return null;
    }
  }

  private getForgeApiDiagnostic(): string {
    this.getForgeApi();
    return this.lastForgeApiDiagnostic || (this.settings.language === 'pt-BR' ? 'A integração com o Statblock Forge está indisponível. Recarregue o Forge e tente novamente.' : 'Statblock Forge is unavailable. Reload the Forge plugin and try again.');
  }

  private async activateView(): Promise<void> {
    // Never reuse the legacy sidebar leaf. The new view type is registered for
    // editor tabs only; getLeaf('tab') creates a fresh main-area tab when needed.
    const leaves = this.app.workspace.getLeavesOfType(DICE_TOGETHER_VIEW_TYPE);
    const leaf = leaves[0] ?? this.app.workspace.getLeaf('tab');
    if (!leaf) return;
    if (leaves.length === 0) {
      await leaf.setViewState({ type: DICE_TOGETHER_VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
    this.app.workspace.trigger('dice-roll-together:opened', t('Ready', this.settings.language));
  }
}


class DiceRollTogetherSettingTab extends PluginSettingTab {
  private readonly plugin: DiceRollTogetherPlugin;
  private statusEl: HTMLElement | null = null;

  constructor(app: App, plugin: DiceRollTogetherPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  override display(): void {
    const { containerEl } = this;
    this.statusEl = null;
    containerEl.empty();
    new Setting(containerEl).setName('Dice Roll Together').setHeading();

    new Setting(containerEl).setName('Online sessions — guided setup').setHeading();
    containerEl.createEl('p', { text: 'LAN sessions and local campaigns do not need Supabase. This one-time setup is only for online sessions. The plugin cannot create database objects automatically with a public key, so it prepares the safe SQL and opens the correct dashboard page for you.' });

    new Setting(containerEl)
      .setName('Step 0 — Create or open a Supabase project')
      .setDesc('Optional if you already have a project.')
      .addButton((button) => button
        .setButtonText('Open Supabase dashboard')
        .onClick(() => window.open('https://supabase.com/dashboard', '_blank', 'noopener,noreferrer')));

    new Setting(containerEl)
      .setName('Supabase Project URL')
      .setDesc('Paste the Project URL shown in your Supabase project API settings.')
      .addText((text) => text
        .setPlaceholder('https://your-project.supabase.co')
        .setValue(this.plugin.settings.supabaseUrl)
        .onChange(async (value: string) => {
          this.plugin.settings.supabaseUrl = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Publishable / anon key')
      .setDesc('Use the public publishable key (sb_publishable_…) or legacy anon key. Never use a secret or service_role key.')
      .addText((text) => {
        text.inputEl.type = 'password';
        text.inputEl.autocomplete = 'off';
        text.setPlaceholder('sb_publishable_… or legacy anon key')
          .setValue(this.plugin.settings.supabasePublicKey)
          .onChange(async (value: string) => {
            this.plugin.settings.supabasePublicKey = value.trim();
            await this.plugin.saveSettings();
          });
      });

    const setupStatus = containerEl.createEl('p', { cls: 'setting-item-description' });
    setupStatus.setText('Step 1: enter the Project URL and public key above, then test the connection.');
    const reportStatus = (message: string, success: boolean | null = null): void => {
      setupStatus.setText(message);
      setupStatus.removeClass('drt-setting-success', 'drt-setting-error');
      if (success === true) setupStatus.addClass('drt-setting-success');
      if (success === false) setupStatus.addClass('drt-setting-error');
    };

    new Setting(containerEl)
      .setName('Step 1 — Check connection and database')
      .setDesc('Checks Supabase Auth, the Data API and the installed Dice Roll Together schema version. Does not create an account or change your database.')
      .addButton((button) => button
        .setButtonText('Check setup')
        .setCta()
        .onClick(async () => {
          button.setButtonText('Checking…');
          button.setDisabled(true);
          try {
            const message = await this.plugin.testSupabaseConnection();
            const ready = /database schema v6 are ready/i.test(message);
            reportStatus(message, ready);
          } catch (error) {
            reportStatus(error instanceof Error ? error.message : String(error), false);
          } finally {
            button.setButtonText('Check setup');
            button.setDisabled(false);
          }
        }));

    new Setting(containerEl)
      .setName('Step 2 — Copy database setup')
      .setDesc('Copies the latest, repeatable SQL setup/upgrade script. It creates the required tables, functions and private-channel policies. Running it again does not delete existing room history.')
      .addButton((button) => button
        .setButtonText('Copy setup SQL')
        .onClick(async () => {
          button.setButtonText('Copying…');
          button.setDisabled(true);
          try {
            await copyTextToClipboard(SUPABASE_SETUP_SQL);
            reportStatus('Setup SQL copied. Open the SQL Editor, paste the script and click Run. Then return here and check the setup again.', true);
          } catch (error) {
            reportStatus(error instanceof Error ? error.message : String(error), false);
          } finally {
            button.setButtonText('Copy setup SQL');
            button.setDisabled(false);
          }
        }));

    new Setting(containerEl)
      .setName('Step 3 — Open your Supabase SQL Editor')
      .setDesc('Opens the SQL Editor for the project in the URL above. Paste the copied script and click Run. The plugin cannot run schema changes using a public key.')
      .addButton((button) => button
        .setButtonText('Open SQL Editor')
        .setCta()
        .onClick(() => {
          const url = this.plugin.getSupabaseDashboardUrl('sql/new');
          if (!url) {
            reportStatus('Could not derive the project reference from this URL. Open your Supabase project manually and select SQL Editor.', false);
            window.open('https://supabase.com/dashboard', '_blank', 'noopener,noreferrer');
            return;
          }
          window.open(url, '_blank', 'noopener,noreferrer');
          reportStatus('SQL Editor opened. Paste the setup script and click Run. Existing room history is preserved.', null);
        }));

    new Setting(containerEl)
      .setName('Step 4 — Verify the setup')
      .setDesc('After SQL Editor reports Success, click Check setup again. A successful result reports database schema v6.')
      .addButton((button) => button
        .setButtonText('Check again')
        .onClick(async () => {
          button.setButtonText('Checking…');
          button.setDisabled(true);
          try {
            const message = await this.plugin.testSupabaseConnection();
            const ready = /database schema v6 are ready/i.test(message);
            reportStatus(message, ready);
          } catch (error) {
            reportStatus(error instanceof Error ? error.message : String(error), false);
          } finally {
            button.setButtonText('Check again');
            button.setDisabled(false);
          }
        }));

    const authHelp = containerEl.createEl('details', { cls: 'drt-settings-help' });
    authHelp.open = true;
    authHelp.createEl('summary', { text: 'Required dashboard setting 1 — Enable Anonymous Sign-Ins' });
    authHelp.createEl('p', { text: 'In Supabase, open Authentication → Sign In / Providers and enable Anonymous Sign-Ins. Players do not need to create Supabase accounts; the plugin uses anonymous identities.' });
    new Setting(authHelp)
      .setName('Open Authentication settings')
      .setDesc('Available when the Project URL is a standard *.supabase.co URL.')
      .addButton((button) => button
        .setButtonText('Open Auth settings')
        .onClick(() => {
          const url = this.plugin.getSupabaseDashboardUrl('auth/providers');
          if (url) window.open(url, '_blank', 'noopener,noreferrer');
          else reportStatus('Open your Supabase project manually and navigate to Authentication → Sign In / Providers.', false);
        }));

    const realtimeHelp = containerEl.createEl('details', { cls: 'drt-settings-help' });
    realtimeHelp.open = true;
    realtimeHelp.createEl('summary', { text: 'Required dashboard setting 2 — Make Realtime Channels Private' });
    realtimeHelp.createEl('p', { text: 'In Supabase Realtime settings, turn off “Allow public access” (private channels only). Dice Roll Together relies on the SQL policies to restrict room requests, events and player-specific messages. Do not make room tables or channels public.' });

    const vaultHelp = containerEl.createEl('details', { cls: 'drt-settings-help' });
    vaultHelp.createEl('summary', { text: 'Optional — Encrypted online identity' });
    vaultHelp.createEl('p', { text: 'Encrypts the anonymous Supabase Auth refresh token and saved GM room invitation on this computer with AES-256-GCM. The passphrase remains local and must be entered again after restarting Obsidian. Without it, cloud sign-in is temporary.' });
    const vaultPassphrase = containerEl.createEl('input', { type: 'password', cls: 'setting-item-control' });
    vaultPassphrase.placeholder = 'Local passphrase (12+ characters)';
    vaultPassphrase.autocomplete = 'new-password';
    new Setting(vaultHelp)
      .setName('Unlock / remember online identity')
      .setDesc('Local encryption only. Never sent to Supabase.')
      .addButton((button) => button
        .setButtonText('Unlock vault')
        .onClick(async () => {
          button.setButtonText('Unlocking…');
          button.setDisabled(true);
          try {
            const message = await this.plugin.unlockSupabaseSessionVault(vaultPassphrase.value);
            reportStatus(message, true);
          } catch (error) {
            reportStatus(error instanceof Error ? error.message : String(error), false);
          } finally {
            button.setButtonText('Unlock vault');
            button.setDisabled(false);
          }
        }))
      .addButton((button) => button
        .setButtonText('Lock')
        .onClick(() => { this.plugin.forgetSupabaseSessionVault(); vaultPassphrase.value = ''; }));

    new Setting(containerEl).setName('Advanced connection').setHeading();
    new Setting(containerEl)
      .setName('Custom relay URL')
      .setDesc('Optional self-hosted WSS relay address. Most users should leave this empty.')
      .addText((text) => text
        .setPlaceholder('wss://relay.example.com')
        .setValue(this.plugin.settings.customRelayUrl)
        .onChange(async (value: string) => {
          this.plugin.settings.customRelayUrl = value.trim();
          await this.plugin.saveSettings();
        }));

    const docs = containerEl.createEl('p', { cls: 'setting-item-description' });
    docs.setText('LAN sessions and local campaigns work without Supabase. Online sessions require the one-time database setup and both required dashboard settings above.');
  }
}