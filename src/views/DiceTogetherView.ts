import { sha256Hex, secureRandomUUID as randomUUID } from '../platform/portableCrypto.ts';
import { ItemView, Modal, Notice, type App, type WorkspaceLeaf } from 'obsidian';
import {
  isCompatibleForgeApi,
  isForgeTemplateRollContract,
  STATBLOCK_FORGE_API_NAME,
  STATBLOCK_FORGE_PLUGIN_ID,
  type ForgeApiProvider,
  type StatblockForgeRollApiV3,
  type ForgeTemplateRollDescriptor,
  type ForgeMountedStatblockViewHandle,
  type ForgeAtlasRollResult,
  type ForgePostRollPresentation,
} from '../integration/statblock-forge/contracts.ts';
import {
  validateRestChoicePicks,
  type RestButton,
  type RestChoice,
  type RestChoicePick,
  type RestRule,
  type RestTarget,
} from '../rest/model.ts';
import { RestWorkspaceService, type RestWorkspaceCharacter, type RestWorkspaceExecuteResult } from '../rest/workspace.ts';
import { t, type Language } from '../i18n.ts';
import type { LocalSessionServer } from '../server/localSessionServer.ts';
import type { RestStateApprovalProposal, PendingRestOperationSummary } from '../server/rest/restSessionAuthority.ts';
import { PlayerSessionClient, type RestForOthersTarget } from '../client/playerSessionClient.ts';
import { createCharacterVerificationProposal } from '../integration/statblock-forge/verifiedProfileAdapter.ts';
import { getRollLogPrimaryText, type RollVisibility, type SharedRollLogEntry } from '../roll-log/model.ts';
import { filterAndSortRollLog, getRollLogParticipants, type RollLogActorFilter, type RollLogSortOrder } from '../roll-log/filters.ts';
import { MANUAL_DIE_TYPES, MAX_MANUAL_POOL_DICE, buildManualDicePoolFormula, getManualDicePoolTypes, type ManualAdvantage, type ManualComparison, type ManualDicePool, type ManualDicePoolOptions, type ManualDieType } from '../core/formula/dicePool.ts';
import { getManualAdvantageSupport, normalizeManualAdvantageSelection, type ManualAdvantageSupport } from '../core/formula/manualAdvantageSupport.ts';
import type { RelayAgentSnapshot } from '../relay/relayAgentClient.ts';
import type { PlayerRelayConfig } from '../relay/playerRelayTunnel.ts';
import { listAllTemplateRollContractDescriptors, MAX_SESSION_TEMPLATE_COUNT } from '../integration/statblock-forge/templateSelection.ts';
import { LiveRefreshScheduler } from './liveRefreshScheduler.ts';
import { buildGmDicePoolRefreshSignature } from './gmDicePoolRefreshSignature.ts';
import { getOrCreateRestDraft } from './restDraftCache.ts';
import { classifyVaultRefresh, type VaultChangeKind } from './vaultRefreshSignals.ts';
import { showRollWaitingOverlay } from '../ui/rollWaitingOverlay.ts';
import type { Campaign, CampaignPlayer } from '../campaigns/model.ts';
import type { ForgeSessionTemplatePackageV1 } from '../integration/statblock-forge/contracts.ts';

function forgePostRollPresentation(postRoll: NonNullable<SharedRollLogEntry['result']['postRoll']>): ForgePostRollPresentation {
  return {
    successes: postRoll.successes,
    netSuccesses: postRoll.netSuccesses,
    diceCount: postRoll.diceCount,
    ...(Number.isSafeInteger(postRoll.remainingDice) ? { remainingDice: postRoll.remainingDice } : {}),
    ...(Number.isSafeInteger(postRoll.consumedDice) ? { consumedDice: postRoll.consumedDice } : {}),
    rules: postRoll.rules.map((rule) => ({
      id: rule.id,
      type: rule.type,
      successes: rule.successes,
      detail: rule.detail,
      ...(rule.groupName ? { groupName: rule.groupName } : {}),
      ...(typeof rule.cancelled === 'boolean' ? { cancelled: rule.cancelled } : {}),
      ...(Array.isArray(rule.selectedDiceIndices) ? { selectedDiceIndices: [...rule.selectedDiceIndices] } : {}),
      ...(Array.isArray(rule.consumedDiceIndices) ? { consumedDiceIndices: [...rule.consumedDiceIndices] } : {}),
      ...(Number.isSafeInteger(rule.criticalSuccessDice) ? { criticalSuccessDice: rule.criticalSuccessDice } : {}),
      ...(Number.isSafeInteger(rule.normalSuccessDice) ? { normalSuccessDice: rule.normalSuccessDice } : {}),
      ...(Number.isSafeInteger(rule.failureDice) ? { failureDice: rule.failureDice } : {}),
      ...(Number.isSafeInteger(rule.criticalFailureDice) ? { criticalFailureDice: rule.criticalFailureDice } : {}),
      ...(Array.isArray(rule.modifications) ? { modifications: rule.modifications.map((item) => ({ ...item })) } : {}),
      ...(Array.isArray(rule.dieTrace) ? { dieTrace: rule.dieTrace.map((item) => ({
        dieIndex: item.dieIndex, outcome: item.outcome, reason: item.reason, consumed: item.consumed,
        ...(Number.isSafeInteger(item.groupIndex) ? { groupIndex: item.groupIndex } : {}),
        ...(typeof item.classificationProtected === 'boolean' ? { classificationProtected: item.classificationProtected } : {}),
        ...(Number.isSafeInteger(item.classificationPriority) ? { classificationPriority: item.classificationPriority } : {}),
      })) } : {}),
    })),
  };
}

function presentSharedRollResultInForge(api: StatblockForgeRollApiV3 | null, entry: SharedRollLogEntry | null): void {
  if (!api?.showDiceRollTogetherResult || !entry) return;
  const result: ForgeAtlasRollResult = {
    id: entry.eventId,
    timestamp: entry.createdAt,
    formula: entry.result.formula,
    rolls: entry.result.rolls.map((die) => ({ ...die })) as unknown as Array<Record<string, unknown>>,
    modifiers: entry.result.modifiers,
    total: entry.result.total,
    ...(entry.result.crit === 'high' || entry.result.crit === 'low' ? { crit: entry.result.crit } : { crit: null }),
    ...(entry.result.diceSet ? { diceSet: { ...entry.result.diceSet } } : {}),
    ...(entry.result.advantage ? { advantage: entry.result.advantage } : {}),
    ...(entry.result.postRoll ? { postRoll: forgePostRollPresentation(entry.result.postRoll) } : {}),
  };
  api.showDiceRollTogetherResult({
    characterName: entry.characterName,
    playerName: entry.playerName,
    fieldLabel: entry.label,
    result,
  });
}

// New view type forces Obsidian to create this view in an editor tab instead of
// reusing the legacy sidebar leaf saved by alpha.1–alpha.44.
export const DICE_TOGETHER_VIEW_TYPE = 'dice-roll-together-main-tab';
type Tab = 'session' | 'character' | 'dice-pool' | 'rest' | 'campaigns' | 'log';
type SessionMode = 'host' | 'join';

export interface DiceTogetherViewOptions {
  getLanguage: () => Language;
  /** True when running as a mobile player client; GM/LAN controls are hidden. */
  isMobile: boolean;
  getCustomRelayUrl: () => string;
  saveCustomRelayUrl: (value: string) => Promise<void>;
  getForgeApi: () => StatblockForgeRollApiV3 | null;
  getForgeApiDiagnostic: () => string;
  syncTrustedTemplates: (selectedTemplateIds: string[]) => Promise<{ added: number; updated: number; removed: number; revokedProfiles: number; removedRestProfiles: number }>; 
  getCharacterAlias: (localCharacterId: string) => Promise<string>;
  onCustomDicePoolRequest: (requestId: string) => void;
  hasSavedResumeCredential: () => boolean;
  hasSavedHostTlsIdentity: () => boolean;
  startHost: (port: number, persistent: boolean, passphrase: string, selectedTemplateIds: string[], relay?: { relayUrl: string; roomId: string; agentToken: string; playerToken: string }, online?: { enabled: boolean; gmDisplayName: string }, campaignId?: string | null) => Promise<void>;
  getCampaigns: () => Campaign[];
  getActiveCampaignId: () => string | null;
  setActiveCampaignId: (campaignId: string | null) => Promise<void>;
  createCampaign: (name: string) => Promise<Campaign>;
  saveCampaign: (campaign: Campaign) => Promise<void>;
  deleteCampaign: (campaignId: string) => Promise<void>;
  addCampaignPlayer: (campaignId: string, player: CampaignPlayer) => Promise<void>;
  removeCampaignPlayer: (campaignId: string, playerId: string) => Promise<void>;
  issueCampaignReturnCode: (campaignId: string, campaignPlayerId: string) => Promise<string>;
  connectViaCampaignCode: (code: string) => Promise<void>;
  isSupabaseConfigured: () => boolean;
  getSupabaseRoomInvite: () => string | null;
  createSupabasePlayerInvite: () => Promise<{ uri: string; inviteToken: string }>;
  revokeSupabasePlayerInvite: (inviteToken: string) => Promise<boolean>;
  hasSavedSupabaseHostInvite: () => boolean;
  getPendingRestOperations: () => Array<PendingRestOperationSummary & { sourcePlayerName: string; sourceOnline: boolean; targetPlayerName: string | null; targetOnline: boolean | null }>;
  retryPendingRestDeliveries: () => { sent: number; waiting: number; blocked: number };
  getSupabaseOutboxStatus: () => { roomActive: boolean; transportConnected: boolean; pending: number; failed: number; oldestCreatedAt: number | null; lastError: string | null };
  retrySupabaseOutbox: () => Promise<void>;
  connectViaSupabase: (inviteText: string, displayName: string) => Promise<void>;
  resumeViaSupabase: (inviteText: string, resumeToken: string, displayName: string) => Promise<void>;
  stopHost: () => Promise<void>;
  getRelayAgentSnapshot: () => RelayAgentSnapshot | null;
  getRelayRoomCredentials: () => { relayUrl: string; roomId: string; agentToken: string; playerToken: string } | null;
  getRelayPlayerConnection: () => PlayerRelayConfig | null;
  clearRelayPlayerConnection: () => void;
  connectViaRelay: (input: PlayerRelayConfig & { sessionCode: string; displayName: string }) => Promise<void>;
  resumeViaRelay: (input: PlayerRelayConfig & { resumeToken: string }) => Promise<void>;
  rotateHostTlsIdentity: (passphrase: string) => Promise<string>;
  resumeSavedConnection: (passphrase: string, hostUrlOverride?: string, certificateFingerprintOverride?: string) => Promise<void>;
  clearSavedResumeCredential: () => Promise<void>;
  setResumeCredentialProtection: (enabled: boolean, passphrase: string) => void;
  hostServer: LocalSessionServer;
  playerClient: PlayerSessionClient;
  notify?: (message: string) => void;
}

function infoDisclosure(text: string, tone: 'muted' | 'warning' | 'step' = 'muted'): HTMLDetailsElement {
  const details = document.createElement('details');
  details.className = `drt-info-disclosure is-${tone}`;
  const summary = document.createElement('summary');
  summary.className = 'drt-info-icon';
  summary.textContent = tone === 'warning' ? '!' : 'ⓘ';
  summary.setAttribute('aria-label', tone === 'warning'
    ? 'Informação importante / Important information'
    : 'Mais informações / More information');
  summary.title = tone === 'warning' ? 'Informação importante / Important information' : 'Mais informações / More information';
  const body = document.createElement('div');
  body.className = 'drt-info-popover';
  body.setAttribute('role', 'note');
  body.textContent = text;
  details.append(summary, body);
  return details;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  // Long explanatory paragraphs are tucked behind a compact info icon. Short
  // statuses, errors and actionable labels remain visible.
  if (tag === 'p' && text !== undefined) {
    if (className === 'drt-muted' && text.length >= 90) {
      return infoDisclosure(text, 'muted') as unknown as HTMLElementTagNameMap[K];
    }
    if (className === 'drt-warning' && text.length >= 125) {
      return infoDisclosure(text, 'warning') as unknown as HTMLElementTagNameMap[K];
    }
  }
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(text: string, onClick: () => void, className = 'drt-button'): HTMLButtonElement {
  const element = node('button', className, text);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

function fieldLabel(label: string, control: HTMLElement): HTMLElement {
  const wrapper = node('label', 'drt-field');
  wrapper.append(node('span', 'drt-field-label', label), control);
  return wrapper;
}

function option(value: string, label: string): HTMLOptionElement {
  const item = node('option', '', label);
  item.value = value;
  return item;
}

function targetName(target: RestTarget): string {
  return target.kind === 'resource' ? target.field : `${target.field} (${target.rows === 'all' ? 'all rows' : target.rows.join(', ')})`;
}

function describeRule(rule: RestRule): string {
  const target = targetName(rule.target);
  switch (rule.does) {
    case 'full': return `Restore ${target} to full`;
    case 'amount': return `Restore ${target} by ${rule.formula}${rule.min !== undefined ? ` (minimum ${rule.min})` : ''}`;
    case 'share': return `Restore ${target} by ${rule.share * 100}% (${rule.round})`;
    case 'set': return `Set ${target} to ${typeof rule.to === 'number' ? rule.to : rule.to.field}`;
    case 'spend': return `Spend from ${targetName(rule.from)} to restore ${target} (${rule.each} per unit)`;
  }
}

interface RestDraftState {
  buttonId: string;
  picks: RestChoicePick[];
  spends: Record<string, number>;
  reviewing: boolean;
  busy: boolean;
  definitionSignature: string;
  idempotencyKey?: string;
  networkProfileSynced?: boolean;
  networkExpectedRevision?: string;
  networkCharacterId?: string;
  forOthersTargets?: RestForOthersTarget[];
  forOthersTargetsLoaded?: boolean;
  forOthersTargetsLoading?: boolean;
  forOthersTargetsError?: string;
  result?: RestWorkspaceExecuteResult;
  error?: string;
}

interface SpendControl {
  ref: string;
  rule: Extract<RestRule, { does: 'spend' }>;
  label: string;
}

function collectSpendControls(buttonDefinition: RestButton, picks: readonly RestChoicePick[]): SpendControl[] {
  const controls: SpendControl[] = [];
  buttonDefinition.rules.forEach((rule, index) => {
    if (rule.does === 'spend') controls.push({ ref: `always:${index}`, rule, label: `Automatic rule ${index + 1}` });
  });
  picks.forEach((pick, pickIndex) => {
    const choice = buttonDefinition.choices?.find((candidate) => candidate.id === pick.choice);
    const action = choice?.actions.find((candidate) => candidate.id === pick.action);
    action?.rules.forEach((rule, ruleIndex) => {
      if (rule.does === 'spend') controls.push({ ref: `pick:${pickIndex}:${ruleIndex}`, rule, label: `${action.name} · rule ${ruleIndex + 1}` });
    });
  });
  return controls;
}

function choiceCount(picks: readonly RestChoicePick[], choiceId: string): number {
  return picks.filter((pick) => pick.choice === choiceId).length;
}

function makePanel(title: string, description?: string): HTMLElement {
  const panel = node('section', 'drt-panel');
  const heading = node('div', 'drt-panel-heading');
  heading.append(node('h3', 'drt-panel-title', title));
  if (description) heading.append(infoDisclosure(description));
  panel.append(heading);
  return panel;
}

class SessionTemplateOverwriteModal extends Modal {
  private settled = false;
  private readonly message: string;
  private readonly cancelLabel: string;
  private readonly replaceLabel: string;
  private readonly onDecision: (accepted: boolean) => void;

  constructor(app: App, message: string, cancelLabel: string, replaceLabel: string, onDecision: (accepted: boolean) => void) {
    super(app);
    this.message = message;
    this.cancelLabel = cancelLabel;
    this.replaceLabel = replaceLabel;
    this.onDecision = onDecision;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('h2', { text: this.replaceLabel });
    contentEl.createEl('p', { text: this.message });
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    const cancel = buttons.createEl('button', { text: this.cancelLabel });
    cancel.addEventListener('click', () => this.finish(false));
    const replace = buttons.createEl('button', { text: this.replaceLabel, cls: 'mod-warning' });
    replace.addEventListener('click', () => this.finish(true));
  }

  onClose(): void {
    this.finish(false);
    this.contentEl.empty();
  }

  private finish(accepted: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.onDecision(accepted);
    this.close();
  }
}

export class DiceTogetherView extends ItemView {
  private readonly options: DiceTogetherViewOptions;
  private readonly registeredViewType: string;
  private activeTab: Tab = 'session';
  private sessionMode: SessionMode = 'host';
  private rollLogActorFilter: RollLogActorFilter = 'all';
  private rollLogSortOrder: RollLogSortOrder = 'newest';
  private hostPort = '8765';
  private relayEnabled = false;
  private relayUrl = 'wss://relay.example.com';
  private relayRoomId = '';
  private relayAgentToken = '';
  private relayPlayerToken = '';
  private joinViaRelay = false;
  private supabaseOnlineEnabled = false;
  private gmDisplayName = 'GM';
  private joinViaSupabase = false;
  private joinMethod: 'campaign' | 'standard' = 'standard';
  private supabaseInviteText = '';
  private createdCloudInvite: { uri: string; inviteToken: string } | null = null;
  private playerRelayUrl = 'wss://relay.example.com';
  private playerRelayRoomId = '';
  private playerRelayToken = '';
  private playerRelayHostPort = '8765';
  private hostError = '';
  private templateChoices: ForgeTemplateRollDescriptor[] = [];
  private selectedTemplateIds = new Set<string>();
  private liveTemplateSelectionDirty = false;
  private templateSyncLoading = false;
  private appliedCampaignTemplateId: string | null = null;
  private newCampaignName = '';
  private newCampaignPlayerName = '';
  private readonly issuedCampaignReturnCodes = new Map<string, string>();
  private campaignReturnCodeInput = '';
  private campaignReturnCodeStatus = '';
  private campaignReturnCodeBusy = false;
  private playerRollWaiting = false;
  private readonly sessionTemplateDownloadBusy = new Set<string>();
  private readonly sessionTemplateDownloadStatus = new Map<string, string>();
  private templateChoicesLoaded = false;
  private templateChoicesLoading = false;
  private templateChoicesAttempted = false;
  private templateChoicesError = '';
  private hostNotice = '';
  private persistHostIdentity = true;
  private hostIdentityPassphrase = '';
  private hostIdentityPassphraseConfirm = '';
  private hostNoticeFingerprint = '';
  private joinAddress = 'wss://127.0.0.1:8765';
  private joinFingerprint = '';
  private joinCode = '';
  private joinName = '';
  private rememberConnection = false;
  private resumePassphrase = '';
  private savedCredentialPassphrase = '';
  private savedResumeHostUrl = '';
  private savedResumeFingerprint = '';
  private joinError = '';
  private joinBusy = false;
  private rollError = '';
  private readonly characterProfileSubmissions = new Map<string, { state: 'preparing' | 'pending' | 'error'; message: string; characterAlias?: string }>();
  private rollCharacterId = '';
  private rollCharacterName = '';
  private rollLabel = 'Roll';
  private rollDicePool: ManualDicePool = {};
  private rollSetDiceSides: number[] = [];
  private rollSetDiceName = '';
  private rollTemplateId = '';
  private rollSetDiceSessionKey = '';
  private rollModifier = 0;
  private rollAdvantage: 'none' | ManualAdvantage = 'none';
  private rollSetDiceAdvantageSupport: ManualAdvantageSupport = { advantage: false, disadvantage: false };
  private rollTargetDie: ManualDieType | '' = '';
  private rollDiceLabel = '';
  private rollKeepDrop: 'none' | 'kh' | 'kl' | 'dh' | 'dl' = 'none';
  private rollKeepDropCount = 1;
  private rollRerollMode: 'none' | 'once' | 'repeat' = 'none';
  private rollRerollOperator: ManualComparison = '=';
  private rollRerollValue = 1;
  private rollExplodeMode: 'none' | 'once' | 'repeat' = 'none';
  private rollExplodeOperator: '>' | '>=' = '>=';
  private rollExplodeValue = 1;
  private rollTallyMode: 'none' | 'successes' | 'failures' = 'none';
  private rollTallyOperator: ManualComparison = '>=';
  private rollTallyValue = 5;
  private rollArithmeticMode: 'none' | 'multiply' | 'divide' = 'none';
  private rollArithmeticValue = 2;
  private rollVisibility: RollVisibility = 'public';
  private renderInProgress = false;
  private renderQueued = false;
  private viewOpen = false;
  private eventsBound = false;
  private autoRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private lastUiSignature = '';
  private autoRefreshPending = false;
  private readonly refreshScheduler: LiveRefreshScheduler;
  private readonly restDraftsByCharacter = new Map<string, RestDraftState>();
  private restSelectedCharacterId = '';
  private restDataRevision = 0;
  private restCharacterSourcePaths = new Set<string>();
  private restCharacterSourcePathsComplete = true;
  private playerCharacterSelectedPath = '';
  private playerCharacterMount: ForgeMountedStatblockViewHandle | null = null;
  private readonly focusOutHandler = (): void => {
    queueMicrotask(() => {
      if (this.autoRefreshPending && !this.isEditingControlFocused()) this.refreshScheduler.request();
    });
  };

  constructor(leaf: WorkspaceLeaf, options: DiceTogetherViewOptions, registeredViewType = DICE_TOGETHER_VIEW_TYPE) {
    super(leaf);
    this.options = options;
    this.registeredViewType = registeredViewType;
    if (options.isMobile) { this.sessionMode = 'join'; this.joinViaSupabase = true; }
    this.refreshScheduler = new LiveRefreshScheduler(() => { void this.performAutomaticRefresh(); }, 80);
    const savedRelayUrl = options.getCustomRelayUrl().trim();
    if (savedRelayUrl) { this.relayUrl = savedRelayUrl; this.playerRelayUrl = savedRelayUrl; }
    const hostRelay = options.getRelayRoomCredentials();
    if (hostRelay) {
      this.relayEnabled = true;
      this.relayUrl = hostRelay.relayUrl;
      this.relayRoomId = hostRelay.roomId;
      this.relayAgentToken = hostRelay.agentToken;
      this.relayPlayerToken = hostRelay.playerToken;
    }
    const playerRelay = options.getRelayPlayerConnection();
    if (playerRelay) {
      this.joinViaRelay = true;
      this.playerRelayUrl = playerRelay.relayUrl;
      this.playerRelayRoomId = playerRelay.roomId;
      this.playerRelayToken = playerRelay.playerToken;
      this.playerRelayHostPort = String(playerRelay.hostPort);
      this.joinFingerprint = playerRelay.hostFingerprint;
    }
  }

  override getViewType(): string { return this.registeredViewType; }
  override getDisplayText(): string { return t('Dice Roll Together', this.language); }
  override getIcon(): string { return 'dice-6'; }

  private get language(): Language { return this.options.getLanguage(); }

  override async onOpen(): Promise<void> {
    this.viewOpen = true;
    const root = this.containerEl.children[1] as HTMLElement;
    root.addEventListener('focusout', this.focusOutHandler);
    if (!this.eventsBound) {
      this.eventsBound = true;
      this.registerEvent(this.app.workspace.on('dice-roll-together:session-state-changed', () => {
        // Host/player protocol events are authoritative UI invalidations. Do not
        // depend on a partial signature: pending joins, approvals and cloud state
        // must refresh immediately even when a derived field was omitted.
        this.checkForAutomaticRefresh(true);
      }));
      this.registerEvent(this.app.workspace.on('dice-roll-together:settings-changed', () => {
        this.checkForAutomaticRefresh(true);
      }));
      this.registerEvent(this.app.workspace.on('dice-roll-together:notice', (message: string) => {
        if (typeof message === 'string' && message.trim()) new Notice(message);
      }));
      const handleVaultChange = (file: { path?: string }, kind: VaultChangeKind, oldPath?: string): void => {
        const change = classifyVaultRefresh([file.path, oldPath], kind, this.activeTab, this.restCharacterSourcePaths, this.restCharacterSourcePathsComplete);
        if (change.templateCatalogChanged) {
          this.templateChoicesAttempted = false;
          this.templateChoicesLoaded = false;
        }
        if (change.restDataChanged) this.restDataRevision += 1;
        const shouldRefreshSession = change.templateCatalogChanged
          && this.activeTab === 'session' && this.sessionMode === 'host' && !this.options.hostServer.running;
        if (shouldRefreshSession || change.restDataChanged) this.checkForAutomaticRefresh(true);
      };
      this.registerEvent(this.app.vault.on('create', (file) => handleVaultChange(file, 'create')));
      this.registerEvent(this.app.vault.on('modify', (file) => handleVaultChange(file, 'modify')));
      this.registerEvent(this.app.vault.on('delete', (file) => handleVaultChange(file, 'delete')));
      this.registerEvent(this.app.vault.on('rename', (file, oldPath) => handleVaultChange(file, 'rename', oldPath)));
      this.registerEvent(this.app.metadataCache.on('changed', (file) => handleVaultChange(file, 'modify')));
      this.registerEvent(this.app.workspace.on('layout-change', () => this.checkForAutomaticRefresh()));
    }
    if (this.autoRefreshTimer) clearInterval(this.autoRefreshTimer);
    this.autoRefreshTimer = setInterval(() => this.checkForAutomaticRefresh(), 1_200);
    await this.render();
    this.lastUiSignature = this.captureUiSignature();
  }

  override async onClose(): Promise<void> {
    this.viewOpen = false;
    await this.disposePlayerCharacterMount();
    if (this.autoRefreshTimer) clearInterval(this.autoRefreshTimer);
    this.autoRefreshTimer = null;
    this.refreshScheduler.cancel();
    this.autoRefreshPending = false;
    const root = this.containerEl.children[1] as HTMLElement | undefined;
    root?.removeEventListener('focusout', this.focusOutHandler);
  }

  private isEditingControlFocused(): boolean {
    const root = this.containerEl.children[1] as HTMLElement | undefined;
    const active = root?.ownerDocument.activeElement;
    return Boolean(active && root?.contains(active) && active instanceof HTMLElement
      && (active.matches('input, textarea, select') || active.isContentEditable));
  }

  private captureUiSignature(): string {
    const player = this.options.playerClient.getSnapshot();
    const playerState = {
      state: player.state, role: player.role, playerId: player.playerId,
      reason: player.reason, notice: player.notice,
    };
    if (this.activeTab === 'dice-pool' && !this.options.isMobile && this.sessionMode === 'host') {
      const host = this.options.hostServer;
      const snapshot = host.getSnapshot();
      const trustedTemplates = snapshot.running
        ? host.getTrustedTemplateContracts().map((item) => ({
          templateId: item.templateId,
          fingerprint: item.fingerprint,
          diceSetFingerprint: item.diceSetFingerprint,
          diceSetAvailable: item.diceSetAvailable,
        }))
        : [];
      return buildGmDicePoolRefreshSignature({
        sessionMode: this.sessionMode,
        isMobile: this.options.isMobile,
        language: this.language,
        hostRunning: snapshot.running,
        sessionId: snapshot.sessionId,
        forgeAvailable: Boolean(this.options.getForgeApi()),
        trustedTemplates,
      });
    }
    if (this.activeTab === 'rest') {
      const playerRestEvents = this.options.playerClient.getRestLog();
      const hostRestEvents = this.options.hostServer.getSnapshot().running ? this.options.hostServer.getRestLog() : [];
      return JSON.stringify({
        player: playerState,
        forge: Boolean(this.options.getForgeApi()),
        selectedCharacterId: this.restSelectedCharacterId,
        restDataRevision: this.restDataRevision,
        playerRestEvents: playerRestEvents.map((item) => item.eventId),
        hostRestEvents: hostRestEvents.map((item) => item.eventId),
      });
    }
    if (this.activeTab === 'log') {
      const host = this.options.hostServer;
      const hostRolls = host.getRollLog();
      const hostRests = host.getRestLog();
      const playerRolls = this.options.playerClient.getRollLog();
      const playerRests = this.options.playerClient.getRestLog();
      const activeCampaignId = this.options.getActiveCampaignId();
      const campaignLog = this.options.getCampaigns().find((item) => item.id === activeCampaignId)?.diceLog ?? [];
      return JSON.stringify({
        hostRunning: host.getSnapshot().running,
        activeCampaignId,
        rollLogActorFilter: this.rollLogActorFilter,
        rollLogSortOrder: this.rollLogSortOrder,
        campaignRolls: campaignLog.map((item) => item.eventId),
        rolls: (host.getSnapshot().running || hostRolls.length > 0 ? hostRolls : playerRolls).map((item) => item.eventId),
        rests: (host.getSnapshot().running || hostRests.length > 0 ? hostRests : playerRests).map((item) => item.eventId),
      });
    }
    const host = this.options.hostServer;
    const snapshot = host.getSnapshot();
    const cloud = this.options.getSupabaseOutboxStatus();
    const relay = this.options.getRelayAgentSnapshot();
    const pending = this.options.getPendingRestOperations();
    return JSON.stringify({
      mode: this.sessionMode,
      host: {
        running: snapshot.running, sessionId: snapshot.sessionId, sessionCode: snapshot.sessionCode,
        port: snapshot.port, bindAddress: snapshot.bindAddress,
        addresses: snapshot.addresses.map((item) => [item.address, item.family, item.interfaceName]),
        pending: snapshot.pending.map((item) => [item.requestId, item.displayName, item.requestedAt]),
        players: snapshot.players.map((item) => [item.playerId, item.displayName, item.online, item.connectedAt]),
        persistenceError: snapshot.persistenceError,
        tlsFingerprint: snapshot.tlsFingerprint, tlsIdentityPersistent: snapshot.tlsIdentityPersistent,
      },
      player: playerState,
      profileProposals: host.getCharacterProfileProposals().map((item) => item.proposalId),
      approvedProfiles: host.getApprovedCharacterProfiles().map((item) => item.profileId),
      restProposals: host.getRestStateProposals().map((item) => item.proposalId),
      restOperations: pending.map((item) => [item.idempotencyKey, item.sourceAcknowledged, item.targetAcknowledged, item.sourceOnline, item.targetOnline, item.sourceFailure, item.targetFailure]),
      grants: host.getForOthersGrants().map((item) => [item.sourceCharacterId, item.targetCharacterId]),
      cloud: [cloud.roomActive, cloud.transportConnected, cloud.pending, cloud.failed, cloud.oldestCreatedAt, cloud.lastError],
      relay: relay ? [relay.status, relay.message, relay.connectedAt, relay.activeStreams] : null,
      inviteFingerprint: (() => {
        const invite = this.options.getSupabaseRoomInvite() ?? '';
        return invite ? sha256Hex(invite) : '';
      })(),
    });
  }

  private checkForAutomaticRefresh(force = false): void {
    if (!this.viewOpen) return;
    const signature = this.captureUiSignature();
    const preserveGmDicePoolForm = this.activeTab === 'dice-pool'
      && !this.options.isMobile && this.sessionMode === 'host';
    // Host protocol events are intentionally broad. While the GM is editing a
    // manual pool, ignore those events unless the host session, Forge API,
    // language, or trusted Template catalog actually changed.
    if (signature === this.lastUiSignature && (!force || preserveGmDicePoolForm)) return;
    this.lastUiSignature = signature;
    if (this.activeTab === 'rest' && [...this.restDraftsByCharacter.values()].some((draft) => draft.busy)) {
      this.autoRefreshPending = true;
      this.updateRestConnectionIndicator();
      return;
    }
    this.autoRefreshPending = true;
    this.refreshScheduler.request();
  }

  private async performAutomaticRefresh(): Promise<void> {
    if (!this.viewOpen || !this.autoRefreshPending) return;
    if (this.isEditingControlFocused()) return;
    this.autoRefreshPending = false;
    try {
      await this.render();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[Dice Roll Together] Automatic view refresh failed:', error);
      this.options.notify?.(`The view could not update automatically: ${message}`);
    } finally {
      this.lastUiSignature = this.captureUiSignature();
    }
  }

  private updateRestConnectionIndicator(): void {
    const root = this.containerEl.children[1] as HTMLElement | undefined;
    const indicator = root?.querySelector<HTMLElement>('[data-drt-live="rest-connection"]');
    if (!indicator) return;
    const snapshot = this.options.playerClient.getSnapshot();
    const label = snapshot.state === 'connected' && snapshot.role === 'player'
      ? t('Online Rest · GM authority active', this.language)
      : snapshot.state === 'connecting' || snapshot.state === 'pending'
        ? t('Connection pending · local draft preserved', this.language)
        : t('Offline Rest · local mode', this.language);
    indicator.setText(label);
  }

  private async render(): Promise<void> {
    if (!this.viewOpen) return;
    if (this.renderInProgress) {
      this.renderQueued = true;
      return;
    }
    this.renderInProgress = true;
    try {
      do {
        this.renderQueued = false;
        await this.renderOnce();
      } while (this.renderQueued && this.viewOpen);
    } finally {
      this.renderInProgress = false;
      if (this.renderQueued && this.viewOpen) void this.render();
    }
  }

  private async renderOnce(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement;
    const playerSnapshot = this.options.playerClient.getSnapshot();
    const isConnectedPlayer = playerSnapshot.state === 'connected' && playerSnapshot.role === 'player';
    const hostSnapshot = this.options.hostServer.getSnapshot();
    const isRunningGmHost = !this.options.isMobile && this.sessionMode === 'host' && hostSnapshot.running;
    const canBuildDicePool = isConnectedPlayer || isRunningGmHost;
    const rollSetDiceSessionKey = isConnectedPlayer
      ? `${playerSnapshot.hostUrl ?? ''}|${playerSnapshot.certificateFingerprint ?? ''}|${playerSnapshot.playerId ?? ''}`
      : isRunningGmHost ? `gm|${hostSnapshot.sessionId ?? ''}` : '';
    if (rollSetDiceSessionKey !== this.rollSetDiceSessionKey) {
      this.rollSetDiceSessionKey = rollSetDiceSessionKey;
      this.rollSetDiceName = '';
      this.rollSetDiceSides = [];
      this.rollTemplateId = '';
      this.rollAdvantage = 'none';
      this.rollSetDiceAdvantageSupport = { advantage: false, disadvantage: false };
    }
    if ((this.activeTab === 'campaigns' && (this.options.isMobile || this.sessionMode !== 'host' || isConnectedPlayer))
      || (this.activeTab === 'dice-pool' && !canBuildDicePool)
      || (this.activeTab === 'character' && !isConnectedPlayer)) this.activeTab = 'session';
    await this.disposePlayerCharacterMount();
    root.empty();
    root.addClass('drt-workspace');
    root.classList.toggle('is-mobile', this.options.isMobile);
    // The connected-player Session tab renders its content inside the tab grid.
    // Reserve the bottom clearance inside that scrolling content so the last
    // approval/roll controls can scroll above Obsidian Mobile's bottom chrome.
    root.classList.toggle('is-session-connected', this.options.isMobile && this.activeTab === 'session' && isConnectedPlayer);

    const header = node('div', 'drt-header');
    const headerRow = node('div', 'drt-header-row');
    headerRow.append(
      node('h2', 'drt-title', t('Dice Roll Together', this.language)),
      infoDisclosure(t('A dedicated shared dice and Rest workspace for Statblock Forge.', this.language)),
    );
    header.append(headerRow);
    const tabs = node('nav', 'drt-tabs');
    const tabDefinitions: Array<{ id: Tab; label: string }> = [
      { id: 'session', label: t('Session', this.language) },
      ...(isConnectedPlayer ? [{ id: 'character' as const, label: t('My character', this.language) }] : []),
      ...(canBuildDicePool ? [{ id: 'dice-pool' as const, label: t('Build a dice pool', this.language) }] : []),
      { id: 'rest', label: t('Rest', this.language) },
      ...((!this.options.isMobile && this.sessionMode === 'host' && !(this.options.playerClient.getSnapshot().state === 'connected' && this.options.playerClient.getSnapshot().role === 'player'))
        ? [{ id: 'campaigns' as const, label: t('Campaigns', this.language) }] : []),
      { id: 'log', label: t('Roll Log', this.language) },
    ];
    for (const tab of tabDefinitions) {
      const item = button(tab.label, () => {
        this.activeTab = tab.id;
        void this.render();
      }, `drt-tab${this.activeTab === tab.id ? ' is-active' : ''}`);
      item.setAttribute('aria-pressed', String(this.activeTab === tab.id));
      tabs.append(item);
    }
    const content = node('div', 'drt-content');
    root.append(header, tabs, content);
    if (this.activeTab === 'rest') await this.renderRest(content);
    else if (this.activeTab === 'session') await this.renderSession(content);
    else if (this.activeTab === 'character') await this.renderPlayerCharacter(content);
    else if (this.activeTab === 'dice-pool') await this.renderPlayerRollCard(content, 'pool');
    else if (this.activeTab === 'campaigns') this.renderCampaigns(content);
    else this.renderLog(content);
    this.lastUiSignature = this.captureUiSignature();
  }

  private async disposePlayerCharacterMount(): Promise<void> {
    const mounted = this.playerCharacterMount;
    this.playerCharacterMount = null;
    if (mounted) await mounted.dispose().catch((error: unknown) => {
      console.warn('[Dice Roll Together] Could not dispose the embedded Forge character view:', error);
    });
  }

  private async renderPlayerCharacter(root: HTMLElement): Promise<void> {
    const card = makePanel(
      t('My character', this.language),
      t('View your local Statblock Forge character using the exact Template layout. GM approval is required for session rolls and Rest, not for viewing the local sheet.', this.language),
    );
    const api = this.options.getForgeApi();
    if (!api) {
      const diagnostic = this.options.getForgeApiDiagnostic();
      card.append(node('p', 'drt-warning', diagnostic || t('Statblock Forge must be installed and enabled to display Forge characters.', this.language)));
      root.append(card);
      return;
    }
    if (typeof api.mountCharacterStatblock !== 'function') {
      card.append(node('p', 'drt-warning', t('Update Statblock Forge to a build that supports embedded character rendering.', this.language)));
      root.append(card);
      return;
    }

    // Viewing a local statblock must not depend on a remote GM approval. Approval
    // still gates every session-authoritative roll and Rest operation elsewhere.
    const approvedProfiles = this.options.playerClient.getVerifiedCharacterProfiles();
    let characters: Awaited<ReturnType<typeof api.listCharacters>>;
    try {
      characters = await api.listCharacters();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      card.append(node('p', 'drt-warning', `${t('Forge could not scan the character notes in this Vault:', this.language)} ${detail}`));
      root.append(card);
      return;
    }

    const selectedFromSession = characters.find((item) => item.id === this.rollCharacterId);
    // When the Vault has exactly one Forge statblock it is unambiguous enough to
    // show even if the player has not visited the Session tab yet.
    const preferredLocalId = selectedFromSession?.id ?? (characters.length === 1 ? characters[0]!.id : '');
    if (!this.rollCharacterId && preferredLocalId) this.rollCharacterId = preferredLocalId;

    const candidates: Array<{
      id: string;
      name: string;
      templateId: string;
      current: boolean;
      approved: boolean;
      matchedByName: boolean;
    }> = [];
    for (const character of characters) {
      let snapshot: Awaited<ReturnType<typeof api.readCharacter>>;
      try { snapshot = await api.readCharacter(character.id); }
      catch (error) {
        console.warn('[Dice Roll Together] Could not read a local Forge character while building the mobile sheet list:', character.id, error);
        continue;
      }
      if (!snapshot) continue;
      let alias = '';
      try { alias = await this.options.getCharacterAlias(character.id); }
      catch (error) { console.warn('[Dice Roll Together] Could not read a local character alias; trying the approved name and Template identity:', error); }
      let profile = approvedProfiles.find((item) => item.characterId === alias && item.templateId === snapshot.templateId);
      let matchedByName = false;
      if (!profile) {
        // Device-local aliases can differ. A unique exact name + Template pair
        // may recover an approval, but is never used when the match is ambiguous.
        const normalizedName = character.name.trim().normalize('NFKC').toLocaleLowerCase();
        const nameMatches = approvedProfiles.filter((item) =>
          item.templateId === snapshot.templateId
          && item.characterName.trim().normalize('NFKC').toLocaleLowerCase() === normalizedName,
        );
        if (nameMatches.length === 1) {
          profile = nameMatches[0];
          matchedByName = true;
        }
      }

      // Do not populate the selector with every local NPC/monster note. Show
      // approved characters plus the character explicitly selected in Session.
      // If only one local Forge note exists, preferredLocalId selects it above.
      const explicitlySelected = character.id === preferredLocalId;
      if (!profile && !explicitlySelected) continue;
      candidates.push({
        id: character.id,
        name: character.name,
        templateId: snapshot.templateId,
        current: Boolean(profile && snapshot.templateFingerprint === profile.templateFingerprint),
        approved: Boolean(profile),
        matchedByName,
      });
    }

    candidates.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    if (candidates.length === 0) {
      const detail = characters.length === 0
        ? t('No linked Forge character notes were found on this device. Sync the character Markdown note and its .forgetemplate file, then reopen this tab.', this.language)
        : approvedProfiles.length > 0
          ? t('An approved character profile exists, but its matching Forge note was not found in this Vault. Sync the character note and download its Template from the Session tab.', this.language)
          : t('Select a Forge character in the Session tab to display it here. The local sheet can be viewed before GM approval; session rolls and Rest remain locked until approval.', this.language);
      card.append(node('p', 'drt-warning', detail));
      card.append(button(t('Open Session', this.language), () => { this.activeTab = 'session'; void this.render(); }));
      root.append(card);
      return;
    }

    const selected = candidates.find((item) => item.id === this.playerCharacterSelectedPath)
      ?? candidates.find((item) => item.id === preferredLocalId)
      ?? candidates.find((item) => item.approved)
      ?? candidates[0]!;
    this.playerCharacterSelectedPath = selected.id;
    if (candidates.length > 1) {
      const select = node('select', 'drt-input') as HTMLSelectElement;
      for (const character of candidates) {
        const approvalLabel = character.approved ? t('Approved', this.language) : t('Local only · not approved', this.language);
        const choice = node('option', '', `${character.name} · ${approvalLabel}`) as HTMLOptionElement;
        choice.value = character.id;
        select.append(choice);
      }
      select.value = selected.id;
      select.addEventListener('change', () => {
        this.playerCharacterSelectedPath = select.value;
        void this.render();
      });
      card.append(fieldLabel(t('Forge character', this.language), select));
    } else {
      card.append(node('strong', '', selected.name));
    }
    if (!selected.approved) {
      card.append(node('p', 'drt-warning', t('This Forge sheet is displayed from your local Vault only. Submit it in the Session tab and obtain GM approval before using its Dice Fields or Rest in this session.', this.language)));
      card.append(button(t('Open Session to submit for approval', this.language), () => { this.activeTab = 'session'; void this.render(); }, 'drt-button drt-button-small'));
    } else if (selected.matchedByName) {
      card.append(node('p', 'drt-muted', t('This device used the unique approved character name and Template ID to locate the sheet because its local DRT alias differs from the approving device.', this.language)));
    }
    if (selected.approved && !selected.current) {
      card.append(node('p', 'drt-warning', t('This character or its Template differs from the version approved by the GM. The sheet can be viewed, but Dice Field rolls may require renewed approval.', this.language)));
    }
    root.append(card);
    // Keep the viewport frame and Forge's own render host as separate elements.
    // StatblockRenderSurface adds `statblock-forge__render-host` to the exact
    // container passed to mountCharacterStatblock(); the DRT sizing rule expects
    // that element to be a direct child of this outer frame. Passing `host`
    // itself used to merge both roles, so the child sizing rule never matched on
    // Mobile and the renderer could end up with no usable layout height.
    const host = node('div', 'drt-forge-character-host');
    host.setAttribute('aria-label', t('Character statblock', this.language));
    const surfaceHost = node('div', 'drt-forge-character-mount');
    host.append(surfaceHost);
    root.append(host);
    try {
      const mounted = await api.mountCharacterStatblock(selected.id, surfaceHost);
      if (!host.isConnected || !surfaceHost.isConnected) {
        await mounted.dispose();
        return;
      }
      this.playerCharacterMount = mounted;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      surfaceHost.append(node('p', 'drt-error-line', `${t('Could not render the Forge character:', this.language)} ${message}`));
    }
  }

  private async renderSession(root: HTMLElement): Promise<void> {
    const playerSnapshot = this.options.playerClient.getSnapshot();
    if (playerSnapshot.state === 'connected' && playerSnapshot.role === 'player') {
      await this.renderJoinSession(root);
      return;
    }
    if (this.options.isMobile) { this.sessionMode = 'join'; await this.renderJoinSession(root); return; }
    const modes = node('nav', 'drt-session-modes');
    const hostTab = button(t('Host a session', this.language), () => {
      this.sessionMode = 'host';
      void this.render();
    }, `drt-tab${this.sessionMode === 'host' ? ' is-active' : ''}`);
    const joinTab = button(t('Join a session', this.language), () => {
      this.sessionMode = 'join';
      void this.render();
    }, `drt-tab${this.sessionMode === 'join' ? ' is-active' : ''}`);
    hostTab.setAttribute('aria-pressed', String(this.sessionMode === 'host'));
    joinTab.setAttribute('aria-pressed', String(this.sessionMode === 'join'));
    modes.append(hostTab, joinTab);
    root.append(modes);
    if (this.sessionMode === 'host') this.renderHostSession(root);
    else await this.renderJoinSession(root);
  }

  private renderHostSession(root: HTMLElement): void {
    const snapshot = this.options.hostServer.getSnapshot();
    const activeCampaignId = this.options.getActiveCampaignId();
    const activeCampaign = this.options.getCampaigns().find((item) => item.id === activeCampaignId) ?? null;
    if (snapshot.running && !this.liveTemplateSelectionDirty) {
      // Rehydrate the live selection from the host authority when this view is
      // recreated. The session catalog, not a stale local checkbox cache, is
      // the source of truth while the host is running.
      this.selectedTemplateIds = new Set(this.options.hostServer.getTrustedTemplateContracts().map((item) => item.templateId));
    } else if (!snapshot.running && activeCampaign && this.appliedCampaignTemplateId !== activeCampaign.id) {
      this.selectedTemplateIds = new Set(activeCampaign.templateIds);
      this.appliedCampaignTemplateId = activeCampaign.id;
    }
    if (!this.templateChoicesAttempted && !this.templateChoicesLoading) void this.loadTemplateChoices();
    const card = makePanel(t('GM session host', this.language), t('Run the session server directly on this computer. Players connect over your trusted local network.', this.language));
    const status = node('div', 'drt-inline-status');
    status.append(
      node('span', `drt-status-dot${snapshot.running ? ' is-online' : ' planned'}`),
      node('strong', '', snapshot.running ? t('Host running', this.language) : t('Host stopped', this.language)),
    );
    card.append(status);
    if (activeCampaign) {
      card.append(node('p', 'drt-muted', `${t('Active campaign', this.language)}: ${activeCampaign.name} · ${activeCampaign.templateIds.length} ${t('Templates', this.language)}`));
    }
    if (snapshot.running && this.supabaseOnlineEnabled) {
      const cloud = this.options.getSupabaseOutboxStatus();
      const cloudStatus = node('div', 'drt-inline-status');
      cloudStatus.append(
        node('span', `drt-status-dot${cloud.transportConnected ? ' is-online' : ' planned'}`),
        node('strong', '', cloud.transportConnected
          ? t('Supabase transport connected', this.language)
          : t('Supabase transport disconnected', this.language)),
      );
      card.append(cloudStatus);
    }
    if (snapshot.recoveredFromDisk) {
      card.append(node('p', 'drt-muted', t('Recovered host data', this.language)));
      card.append(node('p', 'drt-muted', t('Previous Roll Log entries, approved players, Rest profiles and pending Rest confirmations were restored. The invitation code is new. Players can reconnect with their current in-memory token or request approval again.', this.language)));
    }
    if (snapshot.persistenceError) {
      card.append(node('p', 'drt-error-line', `${t('Saved host data could not be restored. The data was not overwritten.', this.language)} ${snapshot.persistenceError}`));
    }

    if (!snapshot.running) {
      const onlineLabel = node('label', 'drt-checkbox-field');
      const onlineToggle = node('input', 'drt-checkbox') as HTMLInputElement;
      onlineToggle.type = 'checkbox';
      onlineToggle.checked = this.supabaseOnlineEnabled;
      onlineToggle.addEventListener('change', () => {
        this.supabaseOnlineEnabled = onlineToggle.checked;
        if (this.supabaseOnlineEnabled) this.relayEnabled = false;
        void this.render();
      });
      onlineLabel.append(onlineToggle, node('span', '', t('Host online through Supabase', this.language)));
      card.append(onlineLabel, infoDisclosure(t('Supabase provides private real-time communication and persistent session history. Your computer remains the authority for rolls and Rest. Configure the Project URL, public key and database SQL in Settings first.', this.language)));

      const savedIdentity = this.options.hasSavedHostTlsIdentity();
      if (this.supabaseOnlineEnabled) {
        const gmName = node('input', 'drt-input') as HTMLInputElement;
        gmName.type = 'text'; gmName.maxLength = 40; gmName.value = this.gmDisplayName;
        gmName.placeholder = t('GM display name', this.language);
        gmName.addEventListener('input', () => { this.gmDisplayName = gmName.value; });
        card.append(fieldLabel(t('GM display name', this.language), gmName));
        if (!this.options.isSupabaseConfigured()) {
          card.append(node('p', 'drt-warning', t('Configure Supabase Project URL and publishable key in Obsidian Settings before starting an online session.', this.language)));
        }
      } else {
        const persistLabel = node('label', 'drt-checkbox-field');
        const persistToggle = node('input', 'drt-checkbox') as HTMLInputElement;
        persistToggle.type = 'checkbox';
        persistToggle.checked = this.persistHostIdentity;
        persistToggle.addEventListener('change', () => { this.persistHostIdentity = persistToggle.checked; void this.render(); });
        persistLabel.append(persistToggle, node('span', '', t('Keep the same host TLS identity across restarts (encrypted)', this.language)));
        card.append(persistLabel);
        if (this.persistHostIdentity) {
          const hostPassphrase = node('input', 'drt-input') as HTMLInputElement;
          hostPassphrase.type = 'password';
          hostPassphrase.autocomplete = savedIdentity ? 'current-password' : 'new-password';
          hostPassphrase.value = this.hostIdentityPassphrase;
          hostPassphrase.placeholder = t('GM-local host identity passphrase (12+ characters)', this.language);
          hostPassphrase.addEventListener('input', () => { this.hostIdentityPassphrase = hostPassphrase.value; });
          card.append(fieldLabel(t('Host TLS identity unlock passphrase', this.language), hostPassphrase));
          if (!savedIdentity) {
            const confirm = node('input', 'drt-input') as HTMLInputElement;
            confirm.type = 'password';
            confirm.autocomplete = 'new-password';
            confirm.value = this.hostIdentityPassphraseConfirm;
            confirm.placeholder = t('Confirm host identity passphrase', this.language);
            confirm.addEventListener('input', () => { this.hostIdentityPassphraseConfirm = confirm.value; });
            card.append(fieldLabel(t('Confirm host identity passphrase', this.language), confirm));
          }
          card.append(infoDisclosure(savedIdentity
            ? t('A saved encrypted identity exists. Enter the same passphrase to reuse its certificate and keep the player fingerprint stable across restarts.', this.language)
            : t('The first start creates a certificate and encrypts its private key locally. The passphrase never leaves this computer. If you lose it, you must rotate the identity and players must verify a new fingerprint.', this.language)));
          if (savedIdentity) {
            const rotate = button(t('Rotate saved host TLS identity', this.language), () => { void this.rotateHostIdentity(); }, 'drt-button drt-button-small');
            rotate.disabled = this.hostIdentityPassphrase.length < 12;
            card.append(rotate);
          }
        } else {
          card.append(infoDisclosure(savedIdentity
            ? t('Ephemeral mode is selected. The saved identity remains encrypted on this computer but will not be used for this session.', this.language)
            : t('Ephemeral mode creates a new certificate for this host run. Players must verify its fingerprint again after every restart.', this.language)));
        }
        const port = node('input', 'drt-input') as HTMLInputElement;
        port.type = 'number';
        port.min = '0';
        port.max = '65535';
        port.step = '1';
        port.value = this.hostPort;
        port.addEventListener('input', () => { this.hostPort = port.value; });
        card.append(fieldLabel(t('Port (0 = automatic)', this.language), port));
        card.append(infoDisclosure(t('The host uses TLS. Players must verify the SHA-256 certificate fingerprint out of band before connecting. Turn off persistence only when you intentionally want a new certificate on every start.', this.language)));

        const relayToggleLabel = node('label', 'drt-checkbox-field');
        const relayToggle = node('input', 'drt-checkbox') as HTMLInputElement;
        relayToggle.type = 'checkbox';
        relayToggle.checked = this.relayEnabled;
        relayToggle.addEventListener('change', () => { this.relayEnabled = relayToggle.checked; void this.render(); });
        relayToggleLabel.append(relayToggle, node('span', '', t('Enable optional remote relay', this.language)));
        card.append(relayToggleLabel);
        if (this.relayEnabled) {
          const relayUrl = node('input', 'drt-input') as HTMLInputElement;
          relayUrl.type = 'url'; relayUrl.value = this.relayUrl; relayUrl.placeholder = 'wss://relay.example.com';
          relayUrl.addEventListener('input', () => { this.relayUrl = relayUrl.value; });
          relayUrl.addEventListener('change', () => { void this.options.saveCustomRelayUrl(this.relayUrl).catch((error) => this.options.notify?.(error instanceof Error ? error.message : String(error))); });
          const relayRoom = node('input', 'drt-input') as HTMLInputElement;
          relayRoom.value = this.relayRoomId; relayRoom.placeholder = '32-character room ID'; relayRoom.autocomplete = 'off';
          relayRoom.addEventListener('input', () => { this.relayRoomId = relayRoom.value; });
          const agentToken = node('input', 'drt-input') as HTMLInputElement;
          agentToken.type = 'password'; agentToken.value = this.relayAgentToken; agentToken.autocomplete = 'off'; agentToken.placeholder = t('GM agent token', this.language);
          agentToken.addEventListener('input', () => { this.relayAgentToken = agentToken.value; });
          const playerToken = node('input', 'drt-input') as HTMLInputElement;
          playerToken.type = 'password'; playerToken.value = this.relayPlayerToken; playerToken.autocomplete = 'off'; playerToken.placeholder = t('Player invite token', this.language);
          playerToken.addEventListener('input', () => { this.relayPlayerToken = playerToken.value; });
          card.append(
            fieldLabel(t('Relay WSS address', this.language), relayUrl),
            fieldLabel(t('Relay room ID', this.language), relayRoom),
            fieldLabel(t('GM agent token', this.language), agentToken),
            fieldLabel(t('Player invite token', this.language), playerToken),
            infoDisclosure(t('Create a room on your separately hosted relay service first. The relay only forwards encrypted tunnel bytes; it does not host the game session. Room tokens stay in memory and are not saved in plugin settings.', this.language)),
          );
        }
      }

      if (this.supabaseOnlineEnabled && this.options.hasSavedSupabaseHostInvite()) {
        card.append(infoDisclosure(t('A previous online room is saved on this computer. Unlock the local cloud identity in Obsidian Settings before starting; the host will resume that room and retry pending cloud events.', this.language), 'step'));
      }
      const start = button(t(this.supabaseOnlineEnabled ? 'Start online session' : 'Start local host', this.language), () => { void this.startHost(); }, 'drt-button drt-button-primary');
      const invalidIdentity = !this.supabaseOnlineEnabled && this.persistHostIdentity && (this.hostIdentityPassphrase.length < 12
        || (!savedIdentity && this.hostIdentityPassphrase !== this.hostIdentityPassphraseConfirm));
      start.disabled = this.selectedTemplateIds.size === 0 || invalidIdentity
        || (this.supabaseOnlineEnabled && (!this.options.isSupabaseConfigured() || !this.gmDisplayName.trim()));
      card.append(start);
    } else {
      const cloudInvite = this.options.getSupabaseRoomInvite();
      if (cloudInvite) {
        card.append(node('div', 'drt-inline-status', t('Supabase online session active', this.language)));
        const inviteInput = node('textarea', 'drt-input') as HTMLTextAreaElement;
        inviteInput.readOnly = true;
        inviteInput.rows = 2;
        inviteInput.value = cloudInvite;
        inviteInput.addEventListener('focus', () => inviteInput.select());
        card.append(fieldLabel(t('First player invitation', this.language), inviteInput));
        card.append(button(t('Copy player invitation', this.language), () => { void this.copyText(cloudInvite); }, 'drt-button drt-button-primary'));
        card.append(button(t('Create individual player invitation', this.language), () => {
          void (async () => {
            try { this.createdCloudInvite = await this.options.createSupabasePlayerInvite(); this.hostError = ''; }
            catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
            void this.render();
          })();
        }, 'drt-button'));
        if (this.createdCloudInvite) {
          const nextInvite = node('textarea', 'drt-input') as HTMLTextAreaElement;
          nextInvite.readOnly = true; nextInvite.rows = 2; nextInvite.value = this.createdCloudInvite.uri;
          nextInvite.addEventListener('focus', () => nextInvite.select());
          card.append(fieldLabel(t('New individual invitation', this.language), nextInvite));
          card.append(button(t('Copy new invitation', this.language), () => { void this.copyText(this.createdCloudInvite!.uri); }, 'drt-button drt-button-primary'));
          card.append(button(t('Revoke this invitation', this.language), () => {
            void (async () => {
              try { await this.options.revokeSupabasePlayerInvite(this.createdCloudInvite!.inviteToken); this.createdCloudInvite = null; this.hostError = ''; }
              catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
              void this.render();
            })();
          }, 'drt-button drt-button-danger drt-button-small'));
        }
        card.append(infoDisclosure(t('Each invitation is random, intended for one player account, expires after 24 hours, and can be revoked individually. The invited player still waits for GM approval. Send invitations privately.', this.language), 'warning'));
      } else {
        card.append(node('p', 'drt-muted', snapshot.tlsIdentityPersistent
          ? t('Persistent encrypted TLS identity is active. Players can keep the same verified fingerprint after a host restart.', this.language)
          : t('Ephemeral TLS identity is active. Its fingerprint changes whenever the host restarts.', this.language)));
        card.append(node('p', 'drt-muted', `${t('Session code', this.language)}: ${snapshot.sessionCode ?? ''}`));
        card.append(node('p', 'drt-muted', t('Use this code with the server address, or use the optional relay invitation for players outside your network.', this.language)));
        const activeRelay = this.options.getRelayRoomCredentials();
        const remoteRelayActive = activeRelay !== null;
        const addressList = node('div', 'drt-address-list');
        const ipv4 = snapshot.addresses.filter((address) => address.family === 'IPv4');
        const urls = remoteRelayActive ? [] : ipv4.map((address) => `wss://${address.address}:${snapshot.port}/ws`);
        if (!remoteRelayActive && urls.length === 0 && snapshot.port !== null) urls.push(`wss://127.0.0.1:${snapshot.port}/ws`);
        if (remoteRelayActive) {
          card.append(node('p', 'drt-muted', t('Relay mode is active. The GM listener is bound to loopback only; players must use the remote relay invite. No inbound router port is required.', this.language)));
        } else {
          urls.forEach((url) => {
            const row = node('div', 'drt-address-row');
            row.append(node('code', '', url));
            row.append(button(t('Copy', this.language), () => { void this.copyText(url); }, 'drt-button drt-button-small'));
            addressList.append(row);
          });
          card.append(addressList);
        }
        if (snapshot.tlsFingerprint) {
          const fingerprint = node('code', 'drt-fingerprint', snapshot.tlsFingerprint);
          card.append(fieldLabel(t('TLS certificate fingerprint (SHA-256)', this.language), fingerprint));
          card.append(button(t('Copy fingerprint', this.language), () => { void this.copyText(snapshot.tlsFingerprint ?? ''); }, 'drt-button drt-button-small'));
        }
        const relayStatus = this.options.getRelayAgentSnapshot();
        if (relayStatus) {
          const relayLine = node('div', 'drt-inline-status');
          relayLine.append(node('span', `drt-status-dot${relayStatus.status === 'connected' ? ' is-online' : ' planned'}`));
          relayLine.append(node('strong', '', `${t('Relay agent', this.language)}: ${relayStatus.status}`));
          card.append(relayLine);
          if (relayStatus.message) card.append(node('p', 'drt-muted', relayStatus.message));
        }
        if (remoteRelayActive && activeRelay && snapshot.tlsFingerprint && snapshot.port !== null) {
          card.append(button(t('Copy regular relay fallback details', this.language), () => {
            const invite = [
              `Relay: ${activeRelay.relayUrl}`,
              `Room: ${activeRelay.roomId}`,
              `Player token: ${activeRelay.playerToken}`,
              `GM host port: ${snapshot.port}`,
              `Session code: ${snapshot.sessionCode ?? ''}`,
              'GM TLS SHA-256 fingerprint must be verified and shared separately through a trusted channel.',
            ].join('\n');
            void this.copyText(invite);
          }, 'drt-button drt-button-small'));
        }
        const codeRow = node('div', 'drt-address-row');
        codeRow.append(node('strong', '', snapshot.sessionCode ?? ''));
        if (!remoteRelayActive) {
          codeRow.append(button(t('Copy invite', this.language), () => {
            const invite = `Server: ${urls[0] ?? ''}\nCode: ${snapshot.sessionCode ?? ''}`;
            void this.copyText(invite);
          }, 'drt-button drt-button-small'));
        }
        card.append(codeRow);
      }
      card.append(node('p', 'drt-muted', `${snapshot.players.length} / ${snapshot.maxPlayers} ${t('players in session', this.language)}`));
      card.append(button(t('Stop host', this.language), () => { void this.stopHost(); }, 'drt-button drt-button-danger'));
    }
    if (this.hostNotice) card.append(node('p', 'drt-muted', this.hostNotice));
    if (this.hostNoticeFingerprint) {
      card.append(node('code', 'drt-fingerprint', this.hostNoticeFingerprint));
      card.append(button(t('Copy new fingerprint', this.language), () => { void this.copyText(this.hostNoticeFingerprint); }, 'drt-button drt-button-small'));
    }
    if (this.hostError) card.append(node('p', 'drt-error-line', this.hostError));
    root.append(card);

    if (!snapshot.running) {
      root.append(this.renderTemplateSelection());
      return;
    }
    const pendingCard = makePanel(t('Join requests', this.language), t('Approve each participant before they can enter the session.', this.language));
    if (snapshot.pending.length === 0) pendingCard.append(node('p', 'drt-muted', t('No pending requests.', this.language)));
    for (const request of snapshot.pending) {
      const row = node('div', 'drt-player-row');
      const details = node('div', 'drt-player-details');
      details.append(node('strong', '', request.displayName), node('span', 'drt-muted', request.remoteAddress));
      const actions = node('div', 'drt-actions-row');
      actions.append(
        button(t('Approve', this.language), () => { void this.approveJoin(request.requestId); }, 'drt-button drt-button-primary drt-button-small'),
        button(t('Reject', this.language), () => { this.options.hostServer.rejectJoin(request.requestId); void this.render(); }, 'drt-button drt-button-small'),
      );
      row.append(details, actions);
      pendingCard.append(row);
    }
    root.append(pendingCard);

    const trustedTemplates = this.options.hostServer.getTrustedTemplateContracts();
    const templateCard = makePanel(t('Session Templates', this.language), t("Only Templates in the active trusted catalog can be used by players. Players need the same .forgetemplate and selected Dice Set ID; the GM's custom Set Dice JSON is authoritative and is supplied by the host.", this.language));
    templateCard.append(node('p', 'drt-muted', `${trustedTemplates.length} ${t('Templates enabled for this session', this.language)} · ${t('Template formulas are loaded from the GM copy, not individually approved.', this.language)}`));
    for (const contract of trustedTemplates) {
      templateCard.append(node('div', 'drt-player-row', `${contract.templateName} · ${contract.diceFields.length} Dice Fields · ${contract.templateId} · ${contract.fingerprint.slice(0, 12)}`));
    }
    templateCard.append(node('p', 'drt-muted', t('Use the controls below to add or remove Templates from the active trusted catalog. Applying a changed Template fingerprint can revoke affected character approvals.', this.language)));
    root.append(templateCard);
    root.append(this.renderTemplateSelection(true));

    const profileProposals = this.options.hostServer.getCharacterProfileProposals();
    const profileCard = makePanel(t('Character verification requests', this.language), t('The server compares the player Template ID and execution fingerprint with a unique Template installed in the GM Vault. Formula definitions are read from the GM copy; review only the character reference values. A fresh one-use challenge helps reject replayed or altered snapshots, but it does not prove that client-provided character values are truthful.', this.language));
    if (profileProposals.length === 0) profileCard.append(node('p', 'drt-muted', t('No character profiles are awaiting review.', this.language)));
    for (const proposal of profileProposals) {
      const proposalPanel = node('div', 'drt-profile-proposal');
      proposalPanel.append(
        node('strong', '', `${proposal.profile.characterName} · ${proposal.playerName}`),
        node('p', 'drt-muted', `${t('Matched Template', this.language)}: ${proposal.profile.templateId} · ${proposal.profile.templateFingerprint.slice(0, 16)}…`),
        node('p', 'drt-muted', `${t('Template', this.language)}: ${trustedTemplates.find((item) => item.templateId === proposal.profile.templateId)?.templateName ?? proposal.profile.templateId}`),
        node('p', 'drt-muted', `${t('Fresh snapshot checked', this.language)}: ${new Date(proposal.sourceEvidence.verifiedAt).toLocaleString()} · ${t('Digest', this.language)} ${proposal.sourceEvidence.digest.slice(0, 12)}…`),
      );
      const fields = node('ul', 'drt-profile-field-list');
      for (const field of proposal.hostFields) {
        const item = node('li', 'drt-profile-field-item');
        item.append(node('strong', '', `${field.label} (${field.fieldKey})`));
        item.append(node('span', 'drt-muted', t('Formula loaded from the GM Template', this.language)));
        item.append(node('code', 'drt-roll-formula', field.hostFormula));
        if (field.references.length > 0) item.append(node('span', 'drt-muted', `${t('References', this.language)}: ${field.references.join(', ')}`));
        fields.append(item);
      }
      proposalPanel.append(fields);
      const candidateReferences = [...new Set(proposal.hostFields.flatMap((field) => field.references))].sort();
      const hostValueInputs = new Map<string, HTMLInputElement>();
      if (candidateReferences.length > 0) {
        const valuesPanel = makePanel(t('Character reference values', this.language), t('Candidate values are provided by the player. Confirm or replace them using a trusted character sheet. The GM Template supplies all formulas.', this.language));
        if (candidateReferences.some((reference) => proposal.candidateValues[reference] === undefined)) {
          valuesPanel.append(infoDisclosure(t('Some values could not be resolved automatically on the player computer. Fill every blank value from the trusted character sheet before approving.', this.language), 'warning'));
        }
        for (const reference of candidateReferences) {
          const input = node('input', 'drt-input') as HTMLInputElement;
          input.type = 'number'; input.step = '1'; input.min = '-1000000000'; input.max = '1000000000';
          input.value = String(proposal.candidateValues[reference] ?? '');
          input.placeholder = `${t('Verified value', this.language)}: ${reference}`;
          hostValueInputs.set(reference, input);
          valuesPanel.append(fieldLabel(reference, input));
          input.addEventListener('input', () => refreshApprovalState());
        }
        proposalPanel.append(valuesPanel);
      } else {
        proposalPanel.append(node('p', 'drt-muted', t('These Dice Fields do not reference character numeric values; a matching GM Template is sufficient for formula verification.', this.language)));
      }
      const confirmationLabel = node('label', 'drt-checkbox-field');
      const confirmation = node('input', 'drt-checkbox') as HTMLInputElement;
      confirmation.type = 'checkbox';
      confirmationLabel.append(confirmation, node('span', '', t('I confirm these character values. The formulas are taken from the matching GM Template.', this.language)));
      proposalPanel.append(confirmationLabel);
      const actions = node('div', 'drt-actions-row');
      const approveButton = button(t('Approve matching Template', this.language), () => {
        const values = Object.fromEntries([...hostValueInputs].map(([key, control]) => [key, Number(control.value)]));
        void this.approveCharacterProfile(proposal.proposalId, values);
      }, 'drt-button drt-button-primary drt-button-small');
      const refreshApprovalState = (): void => {
        const valuesReady = candidateReferences.every((key) => {
          const raw = hostValueInputs.get(key)?.value ?? '';
          const number = Number(raw);
          return raw.trim().length > 0 && Number.isSafeInteger(number) && Math.abs(number) <= 1_000_000_000;
        });
        approveButton.disabled = !confirmation.checked || !valuesReady;
      };
      confirmation.addEventListener('change', refreshApprovalState);
      refreshApprovalState();
      actions.append(
        approveButton,
        button(t('Reject', this.language), () => { void this.rejectCharacterProfile(proposal.proposalId); }, 'drt-button drt-button-danger drt-button-small'),
      );
      proposalPanel.append(actions);
      profileCard.append(proposalPanel);
    }
    const approvedProfiles = this.options.hostServer.getApprovedCharacterProfiles();
    if (approvedProfiles.length > 0) {
      profileCard.append(node('h4', 'drt-subheading', t('Approved profiles', this.language)));
      for (const profile of approvedProfiles) {
        const row = node('div', 'drt-player-row');
        row.append(node('div', 'drt-player-details', `${profile.characterName} · ${profile.playerName} · ${profile.templateName} · ${profile.fields.length} Dice Fields · ${Object.keys(profile.authoritativeValues).length} ${t('verified values', this.language)}`));
        row.append(button(t('Revoke', this.language), () => { void this.revokeCharacterProfile(profile.ownerPlayerId, profile.characterId); }, 'drt-button drt-button-danger drt-button-small'));
        profileCard.append(row);
      }
    }
    root.append(profileCard);

    const restStateProposals = this.options.hostServer.getRestStateProposals();
    const restStateCard = makePanel(
      t('Authoritative Rest state', this.language),
      t('The host keeps the approved Resource and Counter values as the source of truth. Review the initial values or any out-of-band changes before allowing network Rest.', this.language),
    );
    if (restStateProposals.length === 0) {
      restStateCard.append(node('p', 'drt-muted', t('No Rest states are awaiting approval.', this.language)));
    }
    for (const proposal of restStateProposals) restStateCard.append(this.renderRestStateProposal(proposal));
    root.append(restStateCard);
    this.renderForOthersPermissions(root);

    const playersCard = makePanel(t('Players', this.language));
    if (snapshot.players.length === 0) playersCard.append(node('p', 'drt-muted', t('No players have joined yet.', this.language)));
    for (const player of snapshot.players) {
      const row = node('div', 'drt-player-row');
      const identity = node('div', 'drt-player-details');
      identity.append(
        node('strong', '', player.displayName),
        node('span', `drt-status-badge${player.online ? ' available' : ' planned'}`, player.online ? t('Online', this.language) : t('Offline', this.language)),
      );
      const actions = node('div', 'drt-actions-row');
      actions.append(button(t('Remove', this.language), () => {
        const confirmed = typeof window === 'undefined' || window.confirm(t('Removing a player revokes their reconnection token and cancels their pending Rest operations. Their existing log entries remain.', this.language));
        if (confirmed) void this.removePlayer(player.playerId);
      }, 'drt-button drt-button-small drt-button-danger'));
      row.append(identity, actions);
      playersCard.append(row);
    }
    root.append(playersCard);
    this.renderRecoveryPanel(root);
  }

  private renderRecoveryPanel(root: HTMLElement): void {
    const operations = this.options.getPendingRestOperations();
    const cloud = this.options.getSupabaseOutboxStatus();
    const card = makePanel(
      t('Recovery & synchronization', this.language),
      t('Inspect pending Rest commits and cloud events. Retrying only resends prepared operations with the same idempotency keys; it does not calculate them again.', this.language),
    );

    if (operations.length === 0) {
      card.append(node('p', 'drt-muted', t('No pending Rest operations.', this.language)));
    } else {
      card.append(node('strong', 'drt-subheading', `${operations.length} ${t('Pending Rest operations', this.language)}`));
      for (const operation of operations) {
        const row = node('div', 'drt-player-row');
        const details = node('div', 'drt-player-details');
        details.append(node('strong', '', operation.kind === 'for-others'
          ? `${operation.sourceCharacterName} → ${operation.targetCharacterName ?? t('Unknown character', this.language)}`
          : operation.sourceCharacterName));
        details.append(node('span', 'drt-muted', `${operation.sourcePlayerName}${operation.kind === 'for-others' && operation.targetPlayerName ? ` → ${operation.targetPlayerName}` : ''} · ${new Date(operation.createdAt).toLocaleString()}`));
        const sourceStatus = operation.sourceAcknowledged
          ? t('Source committed locally', this.language)
          : `${t('Source awaiting local commit', this.language)}${operation.sourceOnline ? '' : ` · ${t('Offline', this.language)}`}`;
        details.append(node('span', 'drt-muted', sourceStatus));
        if (operation.kind === 'for-others') {
          const targetStatus = operation.targetAcknowledged
            ? t('Target committed locally', this.language)
            : `${t('Target awaiting local commit', this.language)}${operation.targetOnline ? '' : ` · ${t('Offline', this.language)}`}`;
          details.append(node('span', 'drt-muted', targetStatus));
        }
        const failures = [operation.sourceFailure, operation.targetFailure].filter((value): value is string => Boolean(value));
        if (failures.length > 0) details.append(infoDisclosure(failures.join(' · '), 'warning'));
        row.append(details);
        card.append(row);
      }
      const retryable = operations.some((operation) => operation.sourceOnline || operation.targetOnline === true);
      const retry = button(t('Retry prepared Rest delivery', this.language), () => {
        try {
          const result = this.options.retryPendingRestDeliveries();
          this.hostNotice = `${t('Prepared Rest delivery retry sent', this.language)}: ${result.sent} · ${t('Waiting for reconnect', this.language)}: ${result.waiting} · ${t('Blocked', this.language)}: ${result.blocked}`;
          this.hostError = '';
        } catch (error) {
          this.hostError = error instanceof Error ? error.message : String(error);
        }
        void this.render();
      }, 'drt-button drt-button-primary drt-button-small');
      retry.disabled = !retryable;
      card.append(retry, infoDisclosure(t('Retrying resends the same prepared Resource/Counter patch. It never rerolls formulas. The Forge receipt makes replay idempotent; offline players receive pending operations when they reconnect.', this.language)));
    }

    if (cloud.roomActive || cloud.pending > 0) {
      card.append(node('h4', 'drt-subheading', t('Cloud synchronization', this.language)));
      card.append(node('div', 'drt-inline-status', `${cloud.pending} ${t('Cloud events waiting to sync', this.language)} · ${cloud.failed} ${t('with previous failures', this.language)}`));
      if (cloud.lastError) card.append(infoDisclosure(`${t('Last synchronization error', this.language)}: ${cloud.lastError}`, 'warning'));
      const retryCloud = button(t('Retry cloud synchronization', this.language), () => {
        void this.options.retrySupabaseOutbox().then(() => {
          this.hostNotice = t('Cloud synchronization retry finished.', this.language);
          this.hostError = '';
        }).catch((error: unknown) => {
          this.hostError = error instanceof Error ? error.message : String(error);
        }).finally(() => { void this.render(); });
      }, 'drt-button drt-button-small');
      retryCloud.disabled = !cloud.roomActive || cloud.pending === 0;
      card.append(retryCloud);
      if (cloud.oldestCreatedAt !== null) card.append(node('span', 'drt-muted', `${t('Oldest pending event', this.language)}: ${new Date(cloud.oldestCreatedAt).toLocaleString()}`));
    }

    if (operations.length === 0 && cloud.pending === 0) card.append(node('p', 'drt-muted', t('No pending recovery work.', this.language)));
    root.append(card);
  }

  private renderForOthersPermissions(root: HTMLElement): void {
    const directory = this.options.hostServer.getRestCharacterDirectory().filter((entry) => entry.stateApproved);
    const sources = directory.filter((entry) => entry.hasForOthersActions);
    const grants = this.options.hostServer.getForOthersGrants();
    const card = makePanel(
      t('For Others permissions', this.language),
      t('Authorize a source character to designate a specific other player character for a Template action marked May be taken for another character. Both characters must have approved Rest states and use the same matching Template. The recipient applies a prepared local patch only after the GM has authorized this exact source-to-recipient pair.', this.language),
    );
    if (sources.length === 0) {
      card.append(node('p', 'drt-muted', t('No approved source characters with For Others actions are available.', this.language)));
      root.append(card);
      return;
    }
    const sourceSelect = node('select', 'drt-select') as HTMLSelectElement;
    sources.forEach((entry) => sourceSelect.append(option(entry.characterId, `${entry.characterName} · ${entry.playerName}`)));
    const targetSelect = node('select', 'drt-select') as HTMLSelectElement;
    const refreshTargets = (): void => {
      const selectedSource = sources.find((entry) => entry.characterId === sourceSelect.value);
      targetSelect.empty();
      const candidates = directory.filter((entry) => selectedSource
        && entry.ownerPlayerId !== selectedSource.ownerPlayerId
        && entry.characterId !== selectedSource.characterId
        && entry.templateId === selectedSource.templateId
        && entry.templateFingerprint === selectedSource.templateFingerprint);
      if (candidates.length === 0) targetSelect.append(option('', t('No compatible approved target characters', this.language)));
      candidates.forEach((entry) => targetSelect.append(option(entry.characterId, `${entry.characterName} · ${entry.playerName}`)));
    };
    sourceSelect.addEventListener('change', refreshTargets);
    refreshTargets();
    card.append(fieldLabel(t('Source character', this.language), sourceSelect));
    card.append(fieldLabel(t('Authorized target', this.language), targetSelect));
    const grantButton = button(t('Authorize target', this.language), () => {
      void this.options.hostServer.setForOthersPermission(
        sources.find((entry) => entry.characterId === sourceSelect.value)?.ownerPlayerId ?? '',
        sourceSelect.value,
        targetSelect.value,
        true,
      ).then(() => this.render()).catch((error: unknown) => {
        this.hostError = error instanceof Error ? error.message : String(error);
        void this.render();
      });
    }, 'drt-button drt-button-primary drt-button-small');
    grantButton.disabled = !targetSelect.value;
    targetSelect.addEventListener('change', () => { grantButton.disabled = !targetSelect.value; });
    card.append(grantButton);

    if (grants.length > 0) {
      card.append(node('h4', 'drt-subheading', t('Active permissions', this.language)));
      for (const grant of grants) {
        const source = directory.find((entry) => entry.characterId === grant.sourceCharacterId);
        const target = directory.find((entry) => entry.characterId === grant.targetCharacterId);
        const row = node('div', 'drt-player-row');
        row.append(node('div', 'drt-player-details', `${source?.characterName ?? grant.sourceCharacterId} → ${target?.characterName ?? grant.targetCharacterId} · ${target?.playerName ?? t('Player', this.language)}`));
        row.append(button(t('Revoke', this.language), () => {
          void this.options.hostServer.setForOthersPermission(grant.sourcePlayerId, grant.sourceCharacterId, grant.targetCharacterId, false)
            .then(() => this.render()).catch((error: unknown) => { this.hostError = error instanceof Error ? error.message : String(error); void this.render(); });
        }, 'drt-button drt-button-danger drt-button-small'));
        card.append(row);
      }
    }
    root.append(card);
  }

  private renderRestStateProposal(proposal: RestStateApprovalProposal): HTMLElement {
    const panel = node('div', 'drt-profile-proposal');
    panel.append(
      node('strong', '', `${proposal.profile.characterName} · ${proposal.playerName}`),
      node('p', 'drt-muted', `${proposal.reason === 'initial-approval' ? t('Initial Rest state', this.language) : t('Rest state changed', this.language)} · ${proposal.profile.templateId} · ${proposal.profile.templateFingerprint.slice(0, 16)}…`),
    );

    const values = node('ul', 'drt-profile-field-list');
    const data = proposal.profile.snapshot.data;
    const resourceValues = data.__forgeResourceValues && typeof data.__forgeResourceValues === 'object' && !Array.isArray(data.__forgeResourceValues)
      ? data.__forgeResourceValues as Record<string, unknown> : {};
    for (const field of proposal.profile.snapshot.template.fields) {
      if (field.type === 'counters' && Array.isArray(data[field.key])) {
        const item = node('li', 'drt-profile-field-item');
        item.append(node('strong', '', `${field.label ?? field.key} (${field.key}) · ${t('Counters', this.language)}`));
        const rows = data[field.key] as unknown[];
        for (const row of rows) {
          if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
          const record = row as Record<string, unknown>;
          const max = typeof record.max === 'number' ? record.max : 0;
          const used = typeof record.used === 'number' ? record.used : 0;
          const name = typeof record.name === 'string' ? record.name : t('Counter row', this.language);
          item.append(node('span', 'drt-muted', `${name}: ${Math.max(0, max - used)} / ${max} ${t('remaining', this.language)} · ${used} ${t('used', this.language)}`));
        }
        values.append(item);
        continue;
      }
      if (field.type === 'number' || field.type === 'rating') {
        const current = resourceValues[field.key] ?? data[field.key];
        if (typeof current !== 'number' || !Number.isSafeInteger(current)) continue;
        const item = node('li', 'drt-profile-field-item');
        const maximum = typeof field.tracks?.max === 'string' ? data[field.tracks.max] : undefined;
        item.append(node('strong', '', `${field.label ?? field.key} (${field.key})`));
        item.append(node('span', 'drt-muted', typeof maximum === 'number' && Number.isSafeInteger(maximum)
          ? `${t('Current', this.language)}: ${current} · ${t('Maximum', this.language)}: ${maximum} · ${field.tracks?.counts === 'up' ? t('Counts up', this.language) : t('Counts down', this.language)}`
          : `${t('Value', this.language)}: ${current}`));
        values.append(item);
      }
    }
    if (values.childElementCount === 0) values.append(node('li', 'drt-muted', t('No tracked Resources or Counter rows were found in this Rest profile.', this.language)));
    panel.append(values);

    const refs = node('p', 'drt-muted', `${t('Rest formula reference values', this.language)}: ${Object.entries(proposal.profile.numericFields).map(([key, value]) => `${key}=${value ?? '—'}`).join(', ') || t('None', this.language)}`);
    panel.append(refs);
    panel.append(node('p', 'drt-warning', t('Compare these values with the player character sheet. After approval, the host will calculate future Rest operations from its own ledger. Changes made locally outside a host Rest require a new review.', this.language)));
    const consent = node('label', 'drt-checkbox-field');
    const check = node('input', 'drt-checkbox') as HTMLInputElement;
    check.type = 'checkbox';
    consent.append(check, node('span', '', t('I checked these initial Resource, Counter and numeric reference values against the character sheet.', this.language)));
    panel.append(consent);
    const approve = button(t('Approve authoritative Rest state', this.language), () => { void this.approveRestStateProposal(proposal.proposalId); }, 'drt-button drt-button-primary drt-button-small');
    approve.disabled = true;
    check.addEventListener('change', () => { approve.disabled = !check.checked; });
    const reject = button(t('Reject', this.language), () => { void this.rejectRestStateProposal(proposal.proposalId); }, 'drt-button drt-button-danger drt-button-small');
    const actions = node('div', 'drt-actions-row');
    actions.append(approve, reject);
    panel.append(actions);
    return panel;
  }

  private async approveRestStateProposal(proposalId: string): Promise<void> {
    try { await this.options.hostServer.approveRestStateProposal(proposalId); this.hostError = ''; }
    catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
    await this.render();
  }

  private async rejectRestStateProposal(proposalId: string): Promise<void> {
    try { await this.options.hostServer.rejectRestStateProposal(proposalId); this.hostError = ''; }
    catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
    await this.render();
  }

  private async approveJoin(requestId: string): Promise<void> {
    try {
      await this.options.hostServer.approveJoin(requestId);
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }

  private async removePlayer(playerId: string): Promise<void> {
    try {
      await this.options.hostServer.removePlayer(playerId);
      this.hostError = '';
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
      this.options.notify?.(this.hostError);
    }
    await this.render();
  }

  private async approveCharacterProfile(proposalId: string, authoritativeValues: Record<string, number>): Promise<void> {
    try { await this.options.hostServer.approveCharacterProfile(proposalId, authoritativeValues); this.hostError = ''; }
    catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
    await this.render();
  }

  private async rejectCharacterProfile(proposalId: string): Promise<void> {
    try { await this.options.hostServer.rejectCharacterProfile(proposalId); this.hostError = ''; }
    catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
    await this.render();
  }

  private async revokeCharacterProfile(playerId: string, characterId: string): Promise<void> {
    try { await this.options.hostServer.revokeCharacterProfile(playerId, characterId); this.hostError = ''; }
    catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
    await this.render();
  }

  private async renderJoinSession(root: HTMLElement): Promise<void> {
    const client = this.options.playerClient.getSnapshot();
    const isConnected = client.state === 'connected';
    const connectionBusy = this.joinBusy || client.state === 'connecting' || client.state === 'pending';
    let connectButton: HTMLButtonElement | null = null;
    const updateConnectAvailability = (): void => {
      if (!connectButton) return;
      const hasName = this.joinName.trim().length > 0;
      const hasSupabaseInvite = this.supabaseInviteText.trim().length > 0;
      const hasRelayDetails = this.playerRelayUrl.trim().length > 0 && this.playerRelayRoomId.trim().length > 0
        && this.playerRelayToken.trim().length > 0 && Number.isInteger(Number(this.playerRelayHostPort))
        && Number(this.playerRelayHostPort) >= 1 && Number(this.playerRelayHostPort) <= 65535
        && this.joinFingerprint.trim().length > 0 && this.joinCode.trim().length === 8;
      const hasDirectDetails = this.joinAddress.trim().length > 0 && this.joinCode.trim().length === 8
        && this.joinFingerprint.trim().length > 0;
      const ready = hasName && (this.joinViaSupabase ? hasSupabaseInvite : this.joinViaRelay ? hasRelayDetails : hasDirectDetails);
      connectButton.disabled = connectionBusy || !ready;
      connectButton.setAttribute('aria-disabled', String(connectButton.disabled));
    };

    // Once connected, the join form is no longer relevant. Keep only connection
    // information and the disconnect action; the player's roll UI stays below.
    if (isConnected) {
      const connectedCard = makePanel(t('Connected to GM session', this.language), t('You are connected. Connection options are hidden until you disconnect.', this.language));
      const status = node('div', 'drt-inline-status');
      status.append(
        node('span', 'drt-status-dot is-online'),
        node('strong', '', `${t('Connection status', this.language)}: ${t(client.state, this.language)}`),
      );
      connectedCard.append(status);
      if (client.hostUrl) connectedCard.append(fieldLabel(t('Server address', this.language), node('code', 'drt-fingerprint', client.hostUrl)));
      if (client.certificateFingerprint) connectedCard.append(fieldLabel(t('TLS certificate fingerprint (SHA-256)', this.language), node('code', 'drt-fingerprint', client.certificateFingerprint)));
      if (client.playerId) connectedCard.append(fieldLabel(t('Player ID', this.language), node('code', 'drt-fingerprint', client.playerId)));
      if (client.notice) connectedCard.append(node('p', 'drt-muted', client.notice));
      if (client.campaignRosterMember) connectedCard.append(node('p', 'drt-muted', t('Campaign player entry active', this.language)));
      connectedCard.append(button(t('Disconnect', this.language), () => {
        this.options.playerClient.disconnect();
        void this.render();
      }, 'drt-button drt-button-danger'));
      root.append(connectedCard);
      this.renderSessionTemplateDownloads(root);
      await this.renderPlayerRollCard(root);
      return;
    }

    const card = makePanel(t('Join a GM session', this.language), t('Choose one connection method. Only the fields needed for that method will be shown.', this.language));
    const joinModes = node('nav', 'drt-session-modes');
    joinModes.setAttribute('role', 'tablist');
    const campaignModeButton = button(t('Campaign code', this.language), () => {
      this.joinMethod = 'campaign';
      void this.render();
    }, `drt-tab${this.joinMethod === 'campaign' ? ' is-active' : ''}`);
    campaignModeButton.setAttribute('role', 'tab');
    campaignModeButton.setAttribute('aria-selected', String(this.joinMethod === 'campaign'));
    campaignModeButton.disabled = connectionBusy;
    const standardModeButton = button(t('Standard invitation', this.language), () => {
      this.joinMethod = 'standard';
      void this.render();
    }, `drt-tab${this.joinMethod === 'standard' ? ' is-active' : ''}`);
    standardModeButton.setAttribute('role', 'tab');
    standardModeButton.setAttribute('aria-selected', String(this.joinMethod === 'standard'));
    standardModeButton.disabled = connectionBusy;
    joinModes.append(campaignModeButton, standardModeButton);
    card.append(joinModes);

    if (this.joinMethod === 'campaign') {
      const campaignCard = makePanel(
        t('Join with a campaign code', this.language),
        t('Use the player entry code generated by the GM. It includes the connection details and restores your campaign identity. First-time campaign entry still requires GM approval of a character sheet.', this.language),
      );
      const campaignInput = node('textarea', 'drt-input') as HTMLTextAreaElement;
      campaignInput.rows = 3;
      campaignInput.spellcheck = false;
      campaignInput.autocomplete = 'off';
      campaignInput.maxLength = 20_000;
      campaignInput.placeholder = 'DRTCAMP1…';
      campaignInput.value = this.campaignReturnCodeInput;
      campaignInput.disabled = connectionBusy || this.campaignReturnCodeBusy;
      let campaignJoinButton: HTMLButtonElement | null = null;
      campaignInput.addEventListener('input', () => {
        this.campaignReturnCodeInput = campaignInput.value.trim();
        if (campaignJoinButton) campaignJoinButton.disabled = connectionBusy || !this.campaignReturnCodeInput;
      });
      campaignCard.append(fieldLabel(t('Campaign entry code', this.language), campaignInput));
      campaignCard.append(infoDisclosure(t('This code replaces the ordinary session invitation for this campaign player. Treat it like a password. The GM can regenerate it to invalidate the previous code.', this.language), 'warning'));
      campaignJoinButton = button(this.campaignReturnCodeBusy ? t('Connecting with campaign code…', this.language) : t('Join campaign', this.language), () => {
        void (async () => {
          this.campaignReturnCodeBusy = true;
          this.joinBusy = true;
          this.joinError = '';
          await this.render();
          try {
            await this.options.connectViaCampaignCode(this.campaignReturnCodeInput);
            this.campaignReturnCodeInput = '';
            this.campaignReturnCodeStatus = t('Campaign identity restored', this.language);
            this.options.notify?.(this.campaignReturnCodeStatus);
          } catch (error) {
            this.joinError = error instanceof Error ? error.message : String(error);
          } finally {
            this.campaignReturnCodeBusy = false;
            this.joinBusy = false;
            await this.render();
          }
        })();
      }, 'drt-button drt-button-primary');
      campaignJoinButton.disabled = connectionBusy || this.campaignReturnCodeBusy || !this.campaignReturnCodeInput.trim();
      campaignCard.append(campaignJoinButton);
      if (this.campaignReturnCodeStatus) campaignCard.append(node('p', this.campaignReturnCodeStatus === t('Campaign identity restored', this.language) ? 'drt-success-line' : 'drt-error-line', this.campaignReturnCodeStatus));
      card.append(campaignCard);
    } else {
      const standardCard = makePanel(t('Standard invitation', this.language), t('Use the complete invitation or the server details supplied by the GM. Campaign entry codes are not used here.', this.language));
      if (this.options.isMobile) {
        this.joinViaSupabase = true;
        this.joinViaRelay = false;
        standardCard.append(infoDisclosure(t('Mobile player mode uses the online Supabase invitation. Local LAN hosting and custom relay connections are Desktop-only.', this.language)));
      } else {
        const supabaseModeLabel = node('label', 'drt-checkbox-field');
        const supabaseMode = node('input', 'drt-checkbox') as HTMLInputElement;
        supabaseMode.type = 'checkbox';
        supabaseMode.checked = this.joinViaSupabase;
        supabaseMode.disabled = connectionBusy;
        supabaseMode.addEventListener('change', () => {
          this.joinViaSupabase = supabaseMode.checked;
          if (this.joinViaSupabase) this.joinViaRelay = false;
          void this.render();
        });
        supabaseModeLabel.append(supabaseMode, node('span', '', t('Join online through Supabase', this.language)));
        standardCard.append(supabaseModeLabel);

        const relayModeLabel = node('label', 'drt-checkbox-field');
        const relayMode = node('input', 'drt-checkbox') as HTMLInputElement;
        relayMode.type = 'checkbox';
        relayMode.checked = this.joinViaRelay;
        relayMode.disabled = connectionBusy || this.joinViaSupabase;
        relayMode.addEventListener('change', () => {
          this.joinViaRelay = relayMode.checked;
          if (this.joinViaRelay) this.joinViaSupabase = false;
          void this.render();
        });
        relayModeLabel.append(relayMode, node('span', '', t('Join through a remote relay (different networks)', this.language)));
        standardCard.append(relayModeLabel);
      }

      const name = node('input', 'drt-input') as HTMLInputElement;
      name.type = 'text';
      name.maxLength = 40;
      name.placeholder = t('Your display name', this.language);
      name.value = this.joinName;
      name.disabled = connectionBusy;
      name.addEventListener('input', () => { this.joinName = name.value; updateConnectAvailability(); });

      if (this.joinViaSupabase) {
        const invite = node('textarea', 'drt-input') as HTMLTextAreaElement;
        invite.rows = 4;
        invite.spellcheck = false;
        invite.autocomplete = 'off';
        invite.placeholder = t('Paste the complete invitation from the GM', this.language);
        invite.value = this.supabaseInviteText;
        invite.disabled = connectionBusy;
        invite.addEventListener('input', () => { this.supabaseInviteText = invite.value; updateConnectAvailability(); });
        standardCard.append(fieldLabel(t('Session invitation', this.language), invite));
        standardCard.append(infoDisclosure(t('Paste the full obsidian:// invitation or the complete JSON supplied by the GM. It already contains the project address and public key; you do not need your own Supabase account or settings. Treat it like a password and do not post it publicly.', this.language), 'warning'));
      } else if (this.joinViaRelay) {
        const relayUrl = node('input', 'drt-input') as HTMLInputElement;
        relayUrl.type = 'url';
        relayUrl.value = this.playerRelayUrl;
        relayUrl.placeholder = 'wss://relay.example.com';
        relayUrl.disabled = connectionBusy;
        relayUrl.addEventListener('input', () => { this.playerRelayUrl = relayUrl.value; updateConnectAvailability(); });
        relayUrl.addEventListener('change', () => { void this.options.saveCustomRelayUrl(this.playerRelayUrl).catch((error) => this.options.notify?.(error instanceof Error ? error.message : String(error))); });
        const relayRoom = node('input', 'drt-input') as HTMLInputElement;
        relayRoom.value = this.playerRelayRoomId;
        relayRoom.placeholder = '32-character room ID';
        relayRoom.disabled = connectionBusy;
        relayRoom.addEventListener('input', () => { this.playerRelayRoomId = relayRoom.value; updateConnectAvailability(); });
        const playerToken = node('input', 'drt-input') as HTMLInputElement;
        playerToken.type = 'password';
        playerToken.value = this.playerRelayToken;
        playerToken.placeholder = t('Player invite token', this.language);
        playerToken.autocomplete = 'off';
        playerToken.disabled = connectionBusy;
        playerToken.addEventListener('input', () => { this.playerRelayToken = playerToken.value; updateConnectAvailability(); });
        const hostPort = node('input', 'drt-input') as HTMLInputElement;
        hostPort.type = 'number';
        hostPort.min = '1';
        hostPort.max = '65535';
        hostPort.value = this.playerRelayHostPort;
        hostPort.disabled = connectionBusy;
        hostPort.addEventListener('input', () => { this.playerRelayHostPort = hostPort.value; updateConnectAvailability(); });
        const code = node('input', 'drt-input') as HTMLInputElement;
        code.type = 'text';
        code.autocomplete = 'off';
        code.maxLength = 8;
        code.placeholder = 'A1B2C3D4';
        code.value = this.joinCode;
        code.disabled = connectionBusy;
        code.addEventListener('input', () => { this.joinCode = code.value.toUpperCase(); updateConnectAvailability(); });
        standardCard.append(
          fieldLabel(t('Relay WSS address', this.language), relayUrl),
          fieldLabel(t('Relay room ID', this.language), relayRoom),
          fieldLabel(t('Player invite token', this.language), playerToken),
          fieldLabel(t('GM host port', this.language), hostPort),
          fieldLabel(t('Session code', this.language), code),
          infoDisclosure(t('The relay forwards encrypted tunnel bytes. It does not execute game rules or store character sheets. Verify the GM fingerprint separately.', this.language), 'muted'),
        );
      } else {
        const address = node('input', 'drt-input') as HTMLInputElement;
        address.type = 'url';
        address.placeholder = 'wss://192.168.1.20:8765';
        address.value = this.joinAddress;
        address.disabled = connectionBusy;
        address.addEventListener('input', () => { this.joinAddress = address.value; updateConnectAvailability(); });
        const code = node('input', 'drt-input') as HTMLInputElement;
        code.type = 'text';
        code.autocomplete = 'off';
        code.maxLength = 8;
        code.placeholder = 'A1B2C3D4';
        code.value = this.joinCode;
        code.disabled = connectionBusy;
        code.addEventListener('input', () => { this.joinCode = code.value.toUpperCase(); updateConnectAvailability(); });
        standardCard.append(fieldLabel(t('Server address', this.language), address), fieldLabel(t('Session code', this.language), code));
      }

      if (!this.joinViaSupabase) {
        const fingerprint = node('input', 'drt-input') as HTMLInputElement;
        fingerprint.type = 'text';
        fingerprint.autocomplete = 'off';
        fingerprint.placeholder = 'sha256:0123… (64 hex characters)';
        fingerprint.value = this.joinFingerprint;
        fingerprint.disabled = connectionBusy;
        fingerprint.addEventListener('input', () => { this.joinFingerprint = fingerprint.value; updateConnectAvailability(); });
        standardCard.append(fieldLabel(t('TLS certificate fingerprint (SHA-256)', this.language), fingerprint));
        standardCard.append(infoDisclosure(t('Verify the fingerprint with the GM through a separate trusted channel before connecting. This prevents accepting an impersonated host.', this.language)));
      }
      standardCard.append(fieldLabel(t('Your display name', this.language), name));

      if ((client.state === 'disconnected' || client.state === 'rejected') && !this.joinViaRelay) {
        const rememberLabel = node('label', 'drt-checkbox-field');
        const remember = node('input', 'drt-checkbox') as HTMLInputElement;
        remember.type = 'checkbox';
        remember.checked = this.rememberConnection;
        remember.addEventListener('change', () => { this.rememberConnection = remember.checked; void this.render(); });
        rememberLabel.append(remember, node('span', '', t('Remember this connection on this device (encrypted)', this.language)));
        standardCard.append(rememberLabel);
        if (this.rememberConnection) {
          const passphrase = node('input', 'drt-input') as HTMLInputElement;
          passphrase.type = 'password';
          passphrase.autocomplete = 'new-password';
          passphrase.minLength = 12;
          passphrase.value = this.resumePassphrase;
          passphrase.placeholder = t('At least 12 characters', this.language);
          passphrase.addEventListener('input', () => { this.resumePassphrase = passphrase.value; });
          standardCard.append(fieldLabel(t('Local unlock passphrase', this.language), passphrase));
          standardCard.append(infoDisclosure(t('The passphrase encrypts the reconnect token on this computer. It is never sent over the network.', this.language)));
        }
        if (this.options.hasSavedResumeCredential()) {
          const saved = makePanel(t('Saved encrypted connection', this.language));
          const unlock = node('input', 'drt-input') as HTMLInputElement;
          unlock.type = 'password';
          unlock.autocomplete = 'current-password';
          unlock.value = this.savedCredentialPassphrase;
          unlock.placeholder = t('Local unlock passphrase', this.language);
          unlock.addEventListener('input', () => { this.savedCredentialPassphrase = unlock.value; });
          saved.append(fieldLabel(t('Local unlock passphrase', this.language), unlock));
          saved.append(button(t('Unlock and reconnect', this.language), () => { void this.resumeSavedConnection(); }, 'drt-button drt-button-primary'));
          saved.append(button(t('Forget saved connection', this.language), () => { void this.forgetSavedConnection(); }, 'drt-button drt-button-danger drt-button-small'));
          standardCard.append(saved);
        }
      }

      connectButton = button(t('Connect to GM', this.language), () => { void this.connectToHost(); }, 'drt-button drt-button-primary');
      standardCard.append(connectButton);
      updateConnectAvailability();
      card.append(standardCard);
    }

    if (client.state === 'connecting' || client.state === 'pending') {
      card.append(node('div', 'drt-inline-status', `${t('Connection status', this.language)}: ${t(client.state, this.language)}`));
      if (client.reason) card.append(node('p', 'drt-muted', client.reason));
      if (client.notice) card.append(node('p', 'drt-muted', client.notice));
    } else if (client.state === 'rejected') {
      card.append(node('p', 'drt-error-line', client.reason ?? t('Connection rejected', this.language)));
    }
    if (this.joinError) card.append(node('p', 'drt-error-line', this.joinError));
    root.append(card);
  }

  private renderCampaignReturnCard(root: HTMLElement): void {
    const card = makePanel(t('Rejoin an existing campaign', this.language), t('Campaign return code attaches your player to the campaign roster. First-time campaign entry requires GM approval of a character sheet; later returns preserve that approval unless it is revoked.', this.language));
    const input = node('input', 'drt-input') as HTMLInputElement;
    input.type = 'text'; input.autocomplete = 'off'; input.maxLength = 14; input.placeholder = 'ABCD-EFGH-JKLM';
    input.value = this.campaignReturnCodeInput; input.disabled = this.campaignReturnCodeBusy;
    input.addEventListener('input', () => { this.campaignReturnCodeInput = input.value.toUpperCase(); });
    card.append(fieldLabel(t('Campaign return code', this.language), input));
    const submit = button(this.campaignReturnCodeBusy ? t('Checking code…', this.language) : t('Rejoin campaign', this.language), () => {
      void (async () => {
        this.campaignReturnCodeBusy = true; this.campaignReturnCodeStatus = '';
        await this.render();
        try {
          const result = await this.options.playerClient.requestCampaignReturnCode(this.campaignReturnCodeInput);
          this.campaignReturnCodeInput = '';
          this.campaignReturnCodeStatus = t('Campaign return confirmed', this.language) + ` · ${result.campaignName} · ${result.playerName}`;
          this.options.notify?.(this.campaignReturnCodeStatus);
        } catch (error) {
          this.campaignReturnCodeStatus = error instanceof Error ? error.message : String(error);
        } finally {
          this.campaignReturnCodeBusy = false;
          await this.render();
        }
      })();
    }, 'drt-button drt-button-primary');
    submit.disabled = this.campaignReturnCodeBusy || this.campaignReturnCodeInput.replace(/[^A-Z0-9]/gi, '').length !== 12;
    card.append(submit);
    if (this.campaignReturnCodeStatus) card.append(node('p', this.campaignReturnCodeStatus.startsWith(t('Campaign return confirmed', this.language)) ? 'drt-success-line' : 'drt-error-line', this.campaignReturnCodeStatus));
    root.append(card);
  }

  private renderSessionTemplateDownloads(root: HTMLElement): void {
    const templates = this.options.playerClient.getSnapshot().availableTemplates;
    const card = makePanel(
      t('Session Templates', this.language),
      t('Download Templates selected by the GM. Downloads are installed permanently in your Forge Template folder. Replacing an existing Template requires confirmation and creates a backup.', this.language),
    );
    if (templates.length === 0) {
      card.append(node('p', 'drt-muted', t('The GM has not made any Templates available in this session.', this.language)));
      root.append(card);
      return;
    }
    const api = this.options.getForgeApi();
    const supported = Boolean(api?.inspectSessionTemplateInstall && api.installSessionTemplatePackage);
    if (!supported) card.append(node('p', 'drt-warning', t('Update Statblock Forge to a build that supports permanent session Template downloads.', this.language)));
    for (const template of templates) {
      const row = node('div', 'drt-session-template-download');
      row.append(node('strong', '', template.templateName));
      row.append(node('code', 'drt-fingerprint', template.templateId));
      const status = this.sessionTemplateDownloadStatus.get(template.templateId);
      if (status) row.append(node('p', 'drt-muted', status));
      const busy = this.sessionTemplateDownloadBusy.has(template.templateId);
      const action = button(
        busy ? t('Downloading Template…', this.language) : t('Download Template', this.language),
        () => { void this.downloadSessionTemplate(template.templateId); },
      );
      action.disabled = busy || !supported;
      row.append(action);
      card.append(row);
    }
    root.append(card);
  }

  private async downloadSessionTemplate(templateId: string): Promise<void> {
    if (this.sessionTemplateDownloadBusy.has(templateId)) return;
    const api = this.options.getForgeApi();
    if (!api?.inspectSessionTemplateInstall || !api.installSessionTemplatePackage) {
      this.sessionTemplateDownloadStatus.set(templateId, t('Update Statblock Forge to a build that supports permanent session Template downloads.', this.language));
      await this.render();
      return;
    }
    this.sessionTemplateDownloadBusy.add(templateId);
    this.sessionTemplateDownloadStatus.set(templateId, t('Downloading Template…', this.language));
    await this.render();
    try {
      const pkg: ForgeSessionTemplatePackageV1 = await this.options.playerClient.requestSessionTemplatePackage(templateId);
      const descriptor = this.options.playerClient.getSnapshot().availableTemplates.find((item) => item.templateId === templateId);
      if (!descriptor || descriptor.fingerprint !== pkg.templateFingerprint) {
        throw new Error(t('The downloaded Template does not match the GM-approved session version.', this.language));
      }
      const inspection = await api.inspectSessionTemplateInstall(pkg);
      let overwrite: { path: string; sha256: string } | undefined;
      if (inspection.status === 'conflict') {
        const existing = inspection.existingPath ?? inspection.targetPath;
        const message = t('Template overwrite confirmation', this.language)
          .replace('{template}', pkg.templateName)
          .replace('{existing}', existing);
        const accepted = await this.confirmSessionTemplateOverwrite(message);
        if (!accepted) {
          this.sessionTemplateDownloadStatus.set(templateId, t('Download cancelled. Your existing Template was not changed.', this.language));
          return;
        }
        if (!inspection.existingPath || !inspection.existingSha256) throw new Error(t('The existing Template could not be safely checked. No file was changed.', this.language));
        overwrite = { path: inspection.existingPath, sha256: inspection.existingSha256 };
      }
      const installed = await api.installSessionTemplatePackage(pkg, overwrite);
      if (inspection.status === 'identical') {
        this.sessionTemplateDownloadStatus.set(templateId, t('This Template is already installed and matches the session version.', this.language));
      } else if (installed.replaced) {
        this.sessionTemplateDownloadStatus.set(templateId, `${t('Template replaced and backup created:', this.language)} ${installed.backupPath ?? ''}`);
      } else {
        this.sessionTemplateDownloadStatus.set(templateId, `${t('Template installed permanently:', this.language)} ${installed.path}`);
      }
      new Notice(this.sessionTemplateDownloadStatus.get(templateId) ?? t('Template installed.', this.language), 8_000);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.sessionTemplateDownloadStatus.set(templateId, message.slice(0, 240));
      new Notice(`${t('Template download failed:', this.language)} ${message}`, 8_000);
    } finally {
      this.sessionTemplateDownloadBusy.delete(templateId);
      await this.render();
    }
  }

  private confirmSessionTemplateOverwrite(message: string): Promise<boolean> {
    return new Promise((resolve) => {
      new SessionTemplateOverwriteModal(
        this.app,
        message,
        t('Cancel', this.language),
        t('Replace Template', this.language),
        resolve,
      ).open();
    });
  }

  private async renderPlayerRollCard(root: HTMLElement, section: 'session' | 'pool' = 'session'): Promise<void> {
    const connectionSnapshot = this.options.playerClient.getSnapshot();
    const isConnectedPlayer = connectionSnapshot.state === 'connected' && connectionSnapshot.role === 'player';
    const isGmHost = !this.options.isMobile && this.sessionMode === 'host' && this.options.hostServer.getSnapshot().running;
    if (section === 'pool' && !isConnectedPlayer && !isGmHost) return;
    const api = this.options.getForgeApi();
    let characters: Array<{ id: string; name: string }> = [];
    if (api) {
      try { characters = await api.listCharacters(); } catch { /* Manual character entry remains available. */ }
    }

    if (section === 'session') {
      const connection = this.options.playerClient.getSnapshot();
      const campaignNeedsApproval = connection.campaignRosterMember && connection.campaignRequiresCharacterApproval;
      const verifiedProfiles = this.options.playerClient.getVerifiedCharacterProfiles();
      const verificationCard = makePanel(
        t(campaignNeedsApproval ? 'Campaign character approval required' : 'Verify a character with the GM', this.language),
        t(campaignNeedsApproval
          ? 'Your campaign invitation restored your player entry, but it does not approve a character sheet. Select a Forge character and submit it for GM review. Campaign dice-pool rolls remain locked until a sheet is approved.'
          : 'Only the opaque character alias, Template ID/fingerprint and required numeric reference values are sent. Formula definitions are loaded from the matching Template on the GM computer; the full statblock stays local. A fresh one-use challenge binds this snapshot to the current request and blocks replay, but it cannot prove that values supplied by this client are truthful.', this.language),
      );
      if (api && characters.length > 0) {
        const verifyCharacter = node('select', 'drt-select') as HTMLSelectElement;
        characters.forEach((character) => verifyCharacter.append(option(character.id, character.name)));
        if (this.rollCharacterId && characters.some((character) => character.id === this.rollCharacterId)) verifyCharacter.value = this.rollCharacterId;
        else verifyCharacter.value = characters[0]!.id;
        this.rollCharacterId = verifyCharacter.value;
        verifyCharacter.addEventListener('change', () => { this.rollCharacterId = verifyCharacter.value; });
        verificationCard.append(fieldLabel(t('Forge character', this.language), verifyCharacter));
        const previousSubmission = this.characterProfileSubmissions.get(verifyCharacter.value);
        if (previousSubmission?.state === 'pending' && previousSubmission.characterAlias
          && verifiedProfiles.some((profile) => profile.characterId === previousSubmission.characterAlias)) {
          this.characterProfileSubmissions.set(verifyCharacter.value, { ...previousSubmission, message: t('The GM approved this character sheet.', this.language) });
        }
        const currentSubmission = this.characterProfileSubmissions.get(verifyCharacter.value);
        const submissionStatus = node('p', currentSubmission?.state === 'error' ? 'drt-error-line' : currentSubmission?.state === 'pending' ? 'drt-success-line' : 'drt-muted', currentSubmission?.message ?? '');
        if (currentSubmission) verificationCard.append(submissionStatus);
        if (currentSubmission?.state !== 'pending') {
          const submitButton = button(currentSubmission?.state === 'error'
            ? t('Submit character for GM approval', this.language)
            : t(campaignNeedsApproval ? 'Submit character for GM approval' : 'Match character Template with GM', this.language), () => {
            const localCharacterId = verifyCharacter.value;
            const existing = this.characterProfileSubmissions.get(localCharacterId);
            if (existing?.state === 'preparing' || existing?.state === 'pending') return;
            this.characterProfileSubmissions.set(localCharacterId, { state: 'preparing', message: t('Preparing approval request…', this.language) });
            submissionStatus.textContent = t('Preparing approval request…', this.language);
            submissionStatus.className = 'drt-muted';
            submitButton.disabled = true;
            void (async () => {
              try {
                const publicCharacterId = await this.options.getCharacterAlias(localCharacterId);
                const challenge = await this.options.playerClient.requestCharacterVerificationChallenge();
                const proposal = await createCharacterVerificationProposal(api, localCharacterId, publicCharacterId, challenge);
                await this.options.playerClient.proposeCharacterProfileAndWait(proposal);
                this.characterProfileSubmissions.set(localCharacterId, {
                  state: 'pending', characterAlias: publicCharacterId,
                  message: t('Character sheet submitted; waiting for GM approval.', this.language),
                });
                this.rollError = '';
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.characterProfileSubmissions.set(localCharacterId, { state: 'error', message });
                this.rollError = message;
              }
              await this.render();
            })();
          }, 'drt-button drt-button-primary');
          submitButton.disabled = currentSubmission?.state === 'preparing';
          verificationCard.append(submitButton);
        }
      } else {
        verificationCard.append(node('p', 'drt-warning', t('Connect Statblock Forge 0.6.0 or newer to submit a character profile.', this.language)));
      }
      const playerNotice = this.options.playerClient.getSnapshot().notice;
      if (playerNotice) verificationCard.append(node('p', 'drt-muted', playerNotice));
      root.append(verificationCard);

      if (verifiedProfiles.length > 0) {
        const approvedCard = makePanel(t('GM-approved Dice Fields', this.language));
        for (const profile of verifiedProfiles) {
          const profilePanel = node('div', 'drt-profile-proposal');
          profilePanel.append(node('strong', '', profile.characterName));
          const fieldSelect = node('select', 'drt-select') as HTMLSelectElement;
          profile.fields.forEach((field) => fieldSelect.append(option(field.fieldKey, `${field.label} (${field.fieldKey})`)));
          const visibilitySelect = node('select', 'drt-select') as HTMLSelectElement;
          visibilitySelect.append(option('public', t('Public', this.language)), option('private', t('Private (you and GM)', this.language)), option('gm-only', t('GM only', this.language)));
          const rollButton = button(t('Roll approved Field', this.language), () => {
            if (this.playerRollWaiting) return;
            void (async () => {
              this.playerRollWaiting = true;
              const closeWaiting = showRollWaitingOverlay(
                t('Waiting for the GM…', this.language),
                t('Your roll was sent to the GM. The result will appear automatically. Please do not click again.', this.language),
              );
              try {
                await this.render();
                const rollEntry = await this.options.playerClient.requestVerifiedDiceFieldRollAndWait({
                  characterId: profile.characterId, fieldKey: fieldSelect.value,
                  sourceRevision: profile.sourceRevision, templateId: profile.templateId, templateFingerprint: profile.templateFingerprint, visibility: visibilitySelect.value as RollVisibility,
                });
                presentSharedRollResultInForge(api, rollEntry);
                this.rollError = '';
              } catch (error) {
                this.rollError = error instanceof Error ? error.message : String(error);
                this.options.notify?.(this.rollError);
              } finally {
                closeWaiting();
                this.playerRollWaiting = false;
                await this.render();
              }
            })();
          }, 'drt-button drt-button-primary');
          profilePanel.append(fieldLabel(t('Dice Field', this.language), fieldSelect), fieldLabel(t('Visibility', this.language), visibilitySelect), rollButton);
          approvedCard.append(profilePanel);
        }
        root.append(approvedCard);
      }
      return;
    }

    const card = makePanel(
      t('Build a dice pool', this.language),
      t(isGmHost
        ? 'Build a dice pool and roll as the GM. Public rolls are shared with the table; GM Only rolls stay on this host.'
        : 'Click dice to build a pool. Configure Forge-compatible modifiers below; the GM host builds and rolls the expression.', this.language),
    );
    const connection = connectionSnapshot;
    if (connection.campaignRosterMember) {
      const approvedProfiles = this.options.playerClient.getVerifiedCharacterProfiles();
      if (approvedProfiles.length === 0) {
        root.append(makePanel(t('Campaign character approval required', this.language), t('Go to Session and submit a character sheet for GM approval before using the campaign dice pool.', this.language)));
        return;
      }
      const approvedAliases = new Set(approvedProfiles.map((profile) => profile.characterId));
      const approvedCharacters: Array<{ id: string; name: string }> = [];
      for (const character of characters) {
        try {
          const alias = await this.options.getCharacterAlias(character.id);
          if (approvedAliases.has(alias)) approvedCharacters.push(character);
        } catch { /* A missing alias cannot be used as an approved campaign character. */ }
      }
      characters = approvedCharacters;
      if (characters.length === 0) {
        root.append(makePanel(t('Open an approved campaign character', this.language), t('The GM approved a character sheet, but that character is not currently available in Statblock Forge. Open the approved character locally and return here.', this.language)));
        return;
      }
    }

    let characterSelect: HTMLSelectElement | null = null;
    let setDiceStatus: HTMLSpanElement | null = null;
    let refreshDiceButtons: () => void = () => undefined;
    let refreshAdvantageSelect: () => void = () => undefined;
    const characterIdInput = node('input', 'drt-input') as HTMLInputElement;
    characterIdInput.type = 'text';
    characterIdInput.maxLength = 100;
    characterIdInput.placeholder = t('Character name or alias', this.language);
    characterIdInput.value = this.rollCharacterId;
    characterIdInput.addEventListener('input', () => { this.rollCharacterId = characterIdInput.value; this.rollCharacterName = characterIdInput.value; });
    if (characters.length > 0) {
      characterSelect = node('select', 'drt-select');
      characters.forEach((character) => characterSelect!.append(option(character.id, character.name)));
      if (!this.rollCharacterId || !characters.some((character) => character.id === this.rollCharacterId)) this.rollCharacterId = characters[0]!.id;
      characterSelect.value = this.rollCharacterId;
      this.rollCharacterName = characters.find((character) => character.id === this.rollCharacterId)?.name ?? '';
      characterSelect.addEventListener('change', () => {
        this.rollCharacterId = characterSelect!.value;
        this.rollCharacterName = characters.find((character) => character.id === this.rollCharacterId)?.name ?? '';
        characterIdInput.value = this.rollCharacterId;
        this.rollSetDiceName = '';
        this.rollSetDiceSides = [];
        this.rollTemplateId = '';
        this.rollAdvantage = 'none';
        this.rollSetDiceAdvantageSupport = { advantage: false, disadvantage: false };
        refreshAdvantageSelect();
        if (setDiceStatus) setDiceStatus.textContent = t('Set Dice pool not loaded', this.language);
        refreshDiceButtons();
        refreshPool();
      });
      card.append(fieldLabel(t('Forge character', this.language), characterSelect));
    } else {
      card.append(node('p', 'drt-warning', t('Statblock Forge is not connected. Enter a display name or alias (never a local Vault path) for this dice-pool roll.', this.language)));
      card.append(fieldLabel(t('Character name or alias', this.language), characterIdInput));
    }

    const picker = node('div', 'drt-dice-picker');
    const pickerLabel = node('div', 'drt-dice-picker-label', t('Add dice', this.language));
    const pickerButtons = node('div', 'drt-dice-picker-buttons');
    const selectedPool = node('div', 'drt-dice-pool-list');
    let sendButton: HTMLButtonElement | null = null;
    const poolSummary = node('code', 'drt-roll-formula', t('No dice selected', this.language));
    const totalLabel = node('span', 'drt-dice-pool-total', `${t('Dice', this.language)}: 0/${MAX_MANUAL_POOL_DICE}`);
    const dieLabel = (type: ManualDieType): string => type === 'F' ? 'dF' : type === '%' ? 'd%' : `d${type}`;
    const getPoolTotal = (): number => Object.values(this.rollDicePool).reduce((sum, count) => sum + (count ?? 0), 0);
    const selectedTypes = (): ManualDieType[] => getManualDicePoolTypes(this.rollDicePool);
    const buildOptions = (): ManualDicePoolOptions => {
      const options: ManualDicePoolOptions = {};
      const supportedAdvantage = normalizeManualAdvantageSelection(this.rollAdvantage, this.rollSetDiceAdvantageSupport);
      if (supportedAdvantage !== 'none') options.advantage = supportedAdvantage;
      const hasTermModifier = this.rollDiceLabel.trim().length > 0 || this.rollKeepDrop !== 'none' || this.rollRerollMode !== 'none'
        || this.rollExplodeMode !== 'none' || this.rollTallyMode !== 'none';
      if (hasTermModifier) {
        if (!this.rollTargetDie || !(this.rollDicePool[this.rollTargetDie] ?? 0)) throw new Error(t('Choose a target die in the pool.', this.language));
        options.targetDie = this.rollTargetDie;
      }
      if (this.rollDiceLabel.trim()) options.label = this.rollDiceLabel.trim();
      if (this.rollKeepDrop !== 'none') options.keepDrop = {
        mode: this.rollKeepDrop.startsWith('k') ? 'keep' : 'drop',
        end: this.rollKeepDrop.endsWith('h') ? 'highest' : 'lowest',
        count: this.rollKeepDropCount,
      };
      if (this.rollRerollMode !== 'none') options.reroll = {
        mode: this.rollRerollMode, operator: this.rollRerollOperator, value: this.rollRerollValue,
      };
      if (this.rollExplodeMode !== 'none') options.explode = {
        mode: this.rollExplodeMode, operator: this.rollExplodeOperator, value: this.rollExplodeValue,
      };
      if (this.rollTallyMode !== 'none') options.tally = {
        mode: this.rollTallyMode, operator: this.rollTallyOperator, value: this.rollTallyValue,
      };
      if (this.rollArithmeticMode !== 'none') options.arithmetic = {
        operator: this.rollArithmeticMode, value: this.rollArithmeticValue,
      };
      return options;
    };
    const targetDieSelect = node('select', 'drt-select') as HTMLSelectElement;
    refreshDiceButtons = (): void => {
      pickerButtons.replaceChildren();
      const available = [...new Set<ManualDieType>([...MANUAL_DIE_TYPES, ...this.rollSetDiceSides, ...selectedTypes()])];
      for (const type of available) {
        pickerButtons.append(button(dieLabel(type), () => {
          if (getPoolTotal() >= MAX_MANUAL_POOL_DICE) {
            this.rollError = t('A dice pool can contain at most 20 dice.', this.language);
          } else {
            this.rollDicePool[type] = (this.rollDicePool[type] ?? 0) + 1;
            if (!this.rollTargetDie) this.rollTargetDie = type;
            this.rollError = '';
          }
          refreshTargetOptions();
          refreshPool();
          if (sendButton) sendButton.disabled = getPoolTotal() < 1;
        }, 'drt-button drt-die-button'));
      }
    };
    let refreshPool: () => void = () => undefined;
    let syncThresholdInputs: () => void = () => undefined;
    const refreshTargetOptions = (): void => {
      const previous = this.rollTargetDie;
      targetDieSelect.replaceChildren(...selectedTypes().map((type) => option(String(type), dieLabel(type))));
      if (!selectedTypes().length) {
        this.rollTargetDie = '';
        targetDieSelect.disabled = true;
      } else {
        if (!this.rollTargetDie || !(this.rollDicePool[this.rollTargetDie] ?? 0)) this.rollTargetDie = selectedTypes()[0]!;
        targetDieSelect.value = String(this.rollTargetDie);
        targetDieSelect.disabled = false;
      }
      if (previous !== this.rollTargetDie) {
        const max = this.rollTargetDie === 'F' || !this.rollTargetDie ? null : this.rollTargetDie === '%' ? 100 : this.rollTargetDie;
        if (this.rollExplodeMode !== 'none' && max !== null) this.rollExplodeValue = max;
        syncThresholdInputs();
        refreshPool();
      }
    };
    refreshPool = (): void => {
      selectedPool.replaceChildren();
      const total = getPoolTotal();
      totalLabel.textContent = `${t('Dice', this.language)}: ${total}/${MAX_MANUAL_POOL_DICE}`;
      const entries = selectedTypes();
      if (entries.length === 0) {
        selectedPool.append(node('p', 'drt-muted', t('No dice selected', this.language)));
        poolSummary.textContent = t('No dice selected', this.language);
      } else {
        for (const type of entries) {
          const count = this.rollDicePool[type] ?? 0;
          const row = node('div', 'drt-dice-pool-item');
          const name = node('strong', '', `${count} × ${dieLabel(type)}`);
          const actions = node('div', 'drt-dice-pool-actions');
          actions.append(
            button('−', () => { this.rollDicePool[type] = Math.max(0, (this.rollDicePool[type] ?? 0) - 1); if (!this.rollDicePool[type]) delete this.rollDicePool[type]; refreshTargetOptions(); refreshPool(); }, 'drt-icon-button'),
            button('+', () => { if (getPoolTotal() < MAX_MANUAL_POOL_DICE) this.rollDicePool[type] = (this.rollDicePool[type] ?? 0) + 1; refreshPool(); }, 'drt-icon-button'),
            button('×', () => { delete this.rollDicePool[type]; refreshTargetOptions(); refreshPool(); }, 'drt-icon-button drt-dice-pool-remove'),
          );
          row.append(name, actions);
          selectedPool.append(row);
        }
        try { poolSummary.textContent = buildManualDicePoolFormula(this.rollDicePool, this.rollModifier, buildOptions()); }
        catch (error) { poolSummary.textContent = error instanceof Error ? error.message : t('Invalid modifier', this.language); }
      }
      for (const control of Array.from(pickerButtons.querySelectorAll('button'))) {
        (control as HTMLButtonElement).disabled = total >= MAX_MANUAL_POOL_DICE;
      }
      if (sendButton) sendButton.disabled = total < 1;
    };

    refreshDiceButtons();

    const advantageSelect = node('select', 'drt-select') as HTMLSelectElement;
    const advantageOption = option('advantage', t('Advantage (Set Dice)', this.language));
    const disadvantageOption = option('disadvantage', t('Disadvantage (Set Dice)', this.language));
    advantageSelect.append(option('none', t('Normal roll', this.language)), advantageOption, disadvantageOption);
    refreshAdvantageSelect = (): void => {
      this.rollAdvantage = normalizeManualAdvantageSelection(this.rollAdvantage, this.rollSetDiceAdvantageSupport);
      advantageOption.disabled = !this.rollSetDiceAdvantageSupport.advantage;
      disadvantageOption.disabled = !this.rollSetDiceAdvantageSupport.disadvantage;
      advantageSelect.value = this.rollAdvantage;
    };
    refreshAdvantageSelect();
    advantageSelect.addEventListener('change', () => {
      this.rollAdvantage = normalizeManualAdvantageSelection(advantageSelect.value as 'none' | ManualAdvantage, this.rollSetDiceAdvantageSupport);
      advantageSelect.value = this.rollAdvantage;
      refreshPool();
    });
    card.append(fieldLabel(t('Advantage / Disadvantage', this.language), advantageSelect));
    card.append(node('p', 'drt-muted', `${t('Advantage and disadvantage use the selected Forge character Template’s Set Dice rules (keep, numeric edge/bane or bonus die).', this.language)} ${t("The Set Dice profile is loaded securely from the GM's session-approved Template. You do not need the custom Set Dice file in your Vault.", this.language)} ${t('Load the GM Set Dice profile to enable any supported advantage rules.', this.language)}`));
    const setDiceRow = node('div', 'drt-actions-row');
    setDiceStatus = node('span', 'drt-muted', this.rollSetDiceName ? `${t('Set Dice', this.language)}: ${this.rollSetDiceName}` : t('Set Dice pool not loaded', this.language)) as HTMLSpanElement;
    const loadSetDiceButton = button(t(isGmHost ? 'Load Set Dice from selected Template' : 'Load Set Dice pool from GM', this.language), () => {
      void (async () => {
        try {
          this.rollAdvantage = 'none';
          this.rollSetDiceAdvantageSupport = { advantage: false, disadvantage: false };
          this.rollSetDiceName = '';
          this.rollSetDiceSides = [];
          this.rollTemplateId = '';
          if (setDiceStatus) setDiceStatus.textContent = t('Set Dice pool not loaded', this.language);
          refreshAdvantageSelect();
          refreshPool();
          if (!api || !characterSelect || !characterSelect.value) throw new Error(t('Select a Forge character to load its Set Dice.', this.language));
          if (typeof api.readCharacterTemplateIdentity !== 'function') {
            throw new Error(t('Update Statblock Forge to 0.5.23 or later to load the GM Set Dice without a local copy.', this.language));
          }
          const identity = await api.readCharacterTemplateIdentity(characterSelect.value);
          if (!identity?.templateId) throw new Error(t('Forge could not identify the selected character Template.', this.language));
          const diceSet = isGmHost
            ? this.options.hostServer.getTrustedTemplateContracts().find((contract) => contract.templateId === identity.templateId)?.diceSet
            : await this.options.playerClient.requestTemplateDiceSet(identity.templateId);
          if (!diceSet) throw new Error(t(isGmHost
            ? 'The selected character Template is not enabled in the active GM session.'
            : 'The GM has not enabled this Template for the current session.', this.language));
          this.rollSetDiceAdvantageSupport = getManualAdvantageSupport(diceSet);
          refreshAdvantageSelect();
          const nextPool: ManualDicePool = {};
          for (const group of diceSet.dice) nextPool[group.sides] = (nextPool[group.sides] ?? 0) + group.count;
          if (Object.values(nextPool).reduce((sum, count) => sum + (count ?? 0), 0) > MAX_MANUAL_POOL_DICE) {
            throw new Error(t('The selected Set Dice exceeds the manual pool limit.', this.language));
          }
          this.rollDicePool = nextPool;
          this.rollSetDiceSides = diceSet.dice.map((group) => group.sides);
          this.rollSetDiceName = diceSet.name;
          this.rollTemplateId = identity.templateId;
          this.rollCharacterId = characterSelect.value;
          this.rollCharacterName = characters.find((character) => character.id === characterSelect!.value)?.name ?? this.rollCharacterName;
          setDiceStatus!.textContent = `${t('Set Dice', this.language)}: ${this.rollSetDiceName}`;
          this.rollTargetDie = selectedTypes()[0] ?? '';
          this.rollError = '';
          refreshDiceButtons();
          refreshTargetOptions();
          refreshPool();
        } catch (error) {
          this.rollError = error instanceof Error ? error.message : String(error);
          void this.render();
        }
      })();
    }, 'drt-button drt-button-small');
    loadSetDiceButton.disabled = !api || !characterSelect;
    setDiceRow.append(loadSetDiceButton, setDiceStatus);
    card.append(setDiceRow);

    const advanced = node('details', 'drt-roll-advanced-options');
    advanced.append(node('summary', '', t('Advanced dice modifiers', this.language)));
    advanced.append(fieldLabel(t('Apply modifiers to', this.language), targetDieSelect));
    targetDieSelect.addEventListener('change', () => { const value = targetDieSelect.value; this.rollTargetDie = selectedTypes().find((type) => String(type) === value) ?? ''; refreshPool(); });
    const diceLabelInput = node('input', 'drt-input') as HTMLInputElement;
    diceLabelInput.type = 'text'; diceLabelInput.maxLength = 24; diceLabelInput.value = this.rollDiceLabel;
    diceLabelInput.placeholder = t('e.g. fire', this.language);
    diceLabelInput.addEventListener('input', () => { this.rollDiceLabel = diceLabelInput.value; refreshPool(); });
    advanced.append(fieldLabel(t('Dice group label', this.language), diceLabelInput));

    const keepDropSelect = node('select', 'drt-select') as HTMLSelectElement;
    keepDropSelect.append(
      option('none', t('No keep/drop', this.language)),
      option('kh', t('Keep highest', this.language)), option('kl', t('Keep lowest', this.language)),
      option('dh', t('Drop highest', this.language)), option('dl', t('Drop lowest', this.language)),
    );
    keepDropSelect.value = this.rollKeepDrop;
    keepDropSelect.addEventListener('change', () => { this.rollKeepDrop = keepDropSelect.value as typeof this.rollKeepDrop; refreshPool(); });
    const keepDropCountInput = node('input', 'drt-input') as HTMLInputElement;
    keepDropCountInput.type = 'number'; keepDropCountInput.min = '1'; keepDropCountInput.max = '20'; keepDropCountInput.step = '1'; keepDropCountInput.value = String(this.rollKeepDropCount);
    keepDropCountInput.addEventListener('input', () => { this.rollKeepDropCount = Number(keepDropCountInput.value); refreshPool(); });
    advanced.append(fieldLabel(t('Keep / Drop', this.language), keepDropSelect), fieldLabel(t('Keep / Drop count', this.language), keepDropCountInput));

    const rerollModeSelect = node('select', 'drt-select') as HTMLSelectElement;
    rerollModeSelect.append(option('none', t('No reroll', this.language)), option('once', t('Reroll once', this.language)), option('repeat', t('Reroll repeatedly', this.language)));
    rerollModeSelect.value = this.rollRerollMode;
    rerollModeSelect.addEventListener('change', () => { this.rollRerollMode = rerollModeSelect.value as typeof this.rollRerollMode; refreshPool(); });
    const rerollOperatorSelect = node('select', 'drt-select') as HTMLSelectElement;
    for (const op of ['=', '<', '<=', '>', '>='] as const) rerollOperatorSelect.append(option(op, op));
    rerollOperatorSelect.value = this.rollRerollOperator;
    rerollOperatorSelect.addEventListener('change', () => { this.rollRerollOperator = rerollOperatorSelect.value as ManualComparison; refreshPool(); });
    const rerollValueInput = node('input', 'drt-input') as HTMLInputElement;
    rerollValueInput.type = 'number'; rerollValueInput.min = '1'; rerollValueInput.max = '100'; rerollValueInput.step = '1'; rerollValueInput.value = String(this.rollRerollValue);
    rerollValueInput.addEventListener('input', () => { this.rollRerollValue = Number(rerollValueInput.value); refreshPool(); });
    advanced.append(fieldLabel(t('Reroll', this.language), rerollModeSelect), fieldLabel(t('Reroll comparison', this.language), rerollOperatorSelect), fieldLabel(t('Reroll threshold', this.language), rerollValueInput));

    const explodeModeSelect = node('select', 'drt-select') as HTMLSelectElement;
    explodeModeSelect.append(option('none', t('No explosion', this.language)), option('once', t('Explode once', this.language)), option('repeat', t('Explode repeatedly', this.language)));
    explodeModeSelect.value = this.rollExplodeMode;
    explodeModeSelect.addEventListener('change', () => { this.rollExplodeMode = explodeModeSelect.value as typeof this.rollExplodeMode; refreshPool(); });
    const explodeOperatorSelect = node('select', 'drt-select') as HTMLSelectElement;
    explodeOperatorSelect.append(option('>=', '>='), option('>', '>'));
    explodeOperatorSelect.value = this.rollExplodeOperator;
    explodeOperatorSelect.addEventListener('change', () => { this.rollExplodeOperator = explodeOperatorSelect.value as '>' | '>='; refreshPool(); });
    const explodeValueInput = node('input', 'drt-input') as HTMLInputElement;
    explodeValueInput.type = 'number'; explodeValueInput.min = '1'; explodeValueInput.max = '100'; explodeValueInput.step = '1'; explodeValueInput.value = String(this.rollExplodeValue);
    explodeValueInput.addEventListener('input', () => { this.rollExplodeValue = Number(explodeValueInput.value); refreshPool(); });
    advanced.append(fieldLabel(t('Exploding dice', this.language), explodeModeSelect), fieldLabel(t('Explosion comparison', this.language), explodeOperatorSelect), fieldLabel(t('Explosion threshold', this.language), explodeValueInput));
    syncThresholdInputs = (): void => {
      const fate = this.rollTargetDie === 'F';
      const max = this.rollTargetDie === '%' ? 100 : typeof this.rollTargetDie === 'number' ? this.rollTargetDie : 100;
      for (const control of [rerollModeSelect, rerollOperatorSelect, rerollValueInput, explodeModeSelect, explodeOperatorSelect, explodeValueInput, tallySelect, tallyOperatorSelect, tallyValueInput]) {
        control.disabled = fate || !this.rollTargetDie;
      }
      if (fate) {
        this.rollRerollMode = 'none'; rerollModeSelect.value = 'none';
        this.rollExplodeMode = 'none'; explodeModeSelect.value = 'none';
        this.rollTallyMode = 'none'; tallySelect.value = 'none';
      }
      rerollValueInput.max = String(max);
      explodeValueInput.max = String(max);
      tallyValueInput.max = String(max);
      if (this.rollRerollValue > max) { this.rollRerollValue = max; rerollValueInput.value = String(max); }
      if (this.rollExplodeValue > max) { this.rollExplodeValue = max; explodeValueInput.value = String(max); }
      if (this.rollTallyValue > max) { this.rollTallyValue = max; tallyValueInput.value = String(max); }
    };

    const tallySelect = node('select', 'drt-select') as HTMLSelectElement;
    tallySelect.append(option('none', t('No tally', this.language)), option('successes', t('Count successes', this.language)), option('failures', t('Count failures', this.language)));
    tallySelect.value = this.rollTallyMode;
    tallySelect.addEventListener('change', () => { this.rollTallyMode = tallySelect.value as typeof this.rollTallyMode; refreshPool(); });
    const tallyOperatorSelect = node('select', 'drt-select') as HTMLSelectElement;
    for (const op of ['=', '<', '<=', '>', '>='] as const) tallyOperatorSelect.append(option(op, op));
    tallyOperatorSelect.value = this.rollTallyOperator;
    tallyOperatorSelect.addEventListener('change', () => { this.rollTallyOperator = tallyOperatorSelect.value as ManualComparison; refreshPool(); });
    const tallyValueInput = node('input', 'drt-input') as HTMLInputElement;
    tallyValueInput.type = 'number'; tallyValueInput.min = '0'; tallyValueInput.max = '100'; tallyValueInput.step = '1'; tallyValueInput.value = String(this.rollTallyValue);
    tallyValueInput.addEventListener('input', () => { this.rollTallyValue = Number(tallyValueInput.value); refreshPool(); });
    advanced.append(fieldLabel(t('Success / Failure tally', this.language), tallySelect), fieldLabel(t('Tally comparison', this.language), tallyOperatorSelect), fieldLabel(t('Tally threshold', this.language), tallyValueInput));

    const arithmeticSelect = node('select', 'drt-select') as HTMLSelectElement;
    arithmeticSelect.append(option('none', t('No total arithmetic', this.language)), option('multiply', t('Multiply total', this.language)), option('divide', t('Divide total', this.language)));
    arithmeticSelect.value = this.rollArithmeticMode;
    arithmeticSelect.addEventListener('change', () => { this.rollArithmeticMode = arithmeticSelect.value as typeof this.rollArithmeticMode; refreshPool(); });
    const arithmeticValueInput = node('input', 'drt-input') as HTMLInputElement;
    arithmeticValueInput.type = 'number'; arithmeticValueInput.min = '2'; arithmeticValueInput.max = '99'; arithmeticValueInput.step = '1'; arithmeticValueInput.value = String(this.rollArithmeticValue);
    arithmeticValueInput.addEventListener('input', () => { this.rollArithmeticValue = Number(arithmeticValueInput.value); refreshPool(); });
    advanced.append(fieldLabel(t('Total arithmetic', this.language), arithmeticSelect), fieldLabel(t('Multiplier / divisor', this.language), arithmeticValueInput));

    const clearPool = button(t('Clear pool', this.language), () => {
      this.rollDicePool = {};
      this.rollTargetDie = '';
      this.rollError = '';
      refreshTargetOptions();
      refreshPool();
      if (sendButton) sendButton.disabled = true;
    }, 'drt-button drt-button-small');
    picker.append(pickerLabel, pickerButtons, selectedPool, totalLabel, poolSummary, clearPool);
    card.append(picker, advanced);

    const modifierInput = node('input', 'drt-input') as HTMLInputElement;
    modifierInput.type = 'number';
    modifierInput.step = '1';
    modifierInput.min = '-999';
    modifierInput.max = '999';
    modifierInput.value = String(this.rollModifier);
    modifierInput.addEventListener('input', () => {
      this.rollModifier = modifierInput.value === '' ? 0 : Number(modifierInput.value);
      refreshPool();
    });
    card.append(fieldLabel(t('Modifier', this.language), modifierInput));
    const label = node('input', 'drt-input') as HTMLInputElement;
    label.type = 'text';
    label.maxLength = 40;
    label.value = this.rollLabel;
    label.addEventListener('input', () => { this.rollLabel = label.value; });
    const visibility = node('select', 'drt-select') as HTMLSelectElement;
    visibility.append(
      option('public', t('Public', this.language)),
      ...(isGmHost
        ? [option('gm-only', t('GM only', this.language))]
        : [option('private', t('Private (you and GM)', this.language)), option('gm-only', t('GM only', this.language))]),
    );
    if (isGmHost && this.rollVisibility === 'private') this.rollVisibility = 'gm-only';
    visibility.value = this.rollVisibility;
    visibility.addEventListener('change', () => { this.rollVisibility = visibility.value as RollVisibility; });
    card.append(fieldLabel(t('Roll label', this.language), label), fieldLabel(t('Visibility', this.language), visibility));

    sendButton = button(t('Roll dice', this.language), () => {
      if (this.playerRollWaiting) return;
      void (async () => {
        this.playerRollWaiting = true;
        const closeWaiting = showRollWaitingOverlay(
          t(isGmHost ? 'Rolling on the GM host…' : 'Waiting for the GM…', this.language),
          t(isGmHost
            ? 'The host is resolving your custom dice pool and will show the result automatically.'
            : 'Your roll was sent to the GM. The result will appear automatically. Please do not click again.', this.language),
        );
        this.rollError = '';
        try {
          await this.render();
          const selectedLocalId = this.rollCharacterId || characterIdInput.value.trim();
          const isForgeCharacter = characters.some((character) => character.id === selectedLocalId);
          const characterId = isForgeCharacter
            ? await this.options.getCharacterAlias(selectedLocalId)
            : (selectedLocalId || 'GM');
          let templateIdentity: { templateId: string } | undefined;
          if (isForgeCharacter && api) {
            if (typeof api.readCharacterTemplateIdentity === 'function') {
              const identity = await api.readCharacterTemplateIdentity(selectedLocalId);
              if (identity?.templateId) {
                templateIdentity = { templateId: identity.templateId };
                this.rollTemplateId = identity.templateId;
              }
            } else if (this.rollTemplateId) {
              templateIdentity = { templateId: this.rollTemplateId };
            }
          }
          const options = buildOptions();
          const rollRequest = {
            characterId,
            characterName: this.rollCharacterName || characterIdInput.value.trim() || 'GM',
            label: label.value,
            dicePool: this.rollDicePool,
            modifier: this.rollModifier,
            options,
            ...(templateIdentity ?? {}),
            visibility: visibility.value as RollVisibility,
          };
          if (isGmHost) {
            const rollEntry = await this.options.hostServer.rollManualDicePoolAsGM({
              requestId: randomUUID(),
              ...rollRequest,
            });
            presentSharedRollResultInForge(api, rollEntry);
          } else {
            const rollEntry = await this.options.playerClient.requestDicePoolRollAndWait(
              rollRequest,
              (requestId) => this.options.onCustomDicePoolRequest(requestId),
            );
            presentSharedRollResultInForge(api, rollEntry);
          }
        } catch (error) {
          this.rollError = error instanceof Error ? error.message : String(error);
          this.options.notify?.(this.rollError);
        } finally {
          closeWaiting();
          this.playerRollWaiting = false;
          await this.render();
        }
      })();
    }, 'drt-button drt-button-primary drt-roll-dice-submit');
    refreshTargetOptions();
    syncThresholdInputs();
    sendButton.disabled = getPoolTotal() < 1;
    card.append(sendButton);
    if (this.rollError) card.append(node('p', 'drt-error-line', this.rollError));
    refreshPool();
    root.append(card);
  }

  private renderTemplateSelection(liveHost = false): HTMLElement {
    const panel = makePanel(
      t(liveHost ? 'Manage trusted Templates' : 'Choose session Templates', this.language),
      t(liveHost
        ? 'Select the .forgetemplate files trusted by this active session. Apply changes to update the GM catalog. Changing a Template fingerprint or removing a Template revokes affected character and Rest approvals.'
        : 'Select only the .forgetemplate files that players may use in this session. Full execution contracts are fetched only for selected Templates.', this.language),
    );
    const selectedCount = this.selectedTemplateIds.size;
    panel.append(node('p', 'drt-muted', `${selectedCount}/${MAX_SESSION_TEMPLATE_COUNT} ${t('Templates selected', this.language)}`));
    const actions = node('div', 'drt-actions-row');
    const refreshList = button(t('Refresh Template list', this.language), () => { void this.loadTemplateChoices(true); }, 'drt-button drt-button-small');
    refreshList.disabled = liveHost && this.templateSyncLoading;
    const selectAll = button(t('Select all available', this.language), () => {
      const candidates = this.templateChoices.filter((item) => item.valid && !item.duplicateId);
      if (candidates.length > MAX_SESSION_TEMPLATE_COUNT) {
        this.hostError = `There are ${candidates.length} valid Templates. Select them manually; a session supports at most ${MAX_SESSION_TEMPLATE_COUNT}.`;
      } else {
        this.selectedTemplateIds = new Set(candidates.map((item) => item.templateId));
        if (liveHost) this.liveTemplateSelectionDirty = true;
        else void this.persistCampaignTemplateSelection();
        this.hostError = '';
      }
      void this.render();
    }, 'drt-button drt-button-small');
    selectAll.disabled = liveHost && this.templateSyncLoading;
    const clear = button(t('Clear selection', this.language), () => {
      this.selectedTemplateIds.clear();
      if (liveHost) this.liveTemplateSelectionDirty = true;
      else void this.persistCampaignTemplateSelection();
      void this.render();
    }, 'drt-button drt-button-small');
    clear.disabled = liveHost && this.templateSyncLoading;
    actions.append(refreshList, selectAll, clear);
    if (liveHost) {
      const reset = button(t('Reset to active trusted list', this.language), () => {
        this.selectedTemplateIds = new Set(this.options.hostServer.getTrustedTemplateContracts().map((item) => item.templateId));
        this.liveTemplateSelectionDirty = false;
        void this.render();
      }, 'drt-button drt-button-small');
      reset.disabled = this.templateSyncLoading;
      actions.append(reset);
    }
    panel.append(actions);
    if (this.templateChoicesLoading) panel.append(node('p', 'drt-muted', t('Loading Template metadata…', this.language)));
    else if (this.templateChoicesError) panel.append(node('p', 'drt-error-line', this.templateChoicesError));
    else if (!this.templateChoicesLoaded) panel.append(node('p', 'drt-muted', t('Load the Template list to choose which Templates are available in this session.', this.language)));
    else if (this.templateChoices.length === 0) panel.append(node('p', 'drt-warning', t('No .forgetemplate files were found in the GM Vault.', this.language)));
    for (const descriptor of this.templateChoices) {
      const row = node('label', 'drt-checkbox-field');
      const checkbox = node('input', 'drt-checkbox') as HTMLInputElement;
      checkbox.type = 'checkbox';
      checkbox.checked = this.selectedTemplateIds.has(descriptor.templateId) && descriptor.valid && !descriptor.duplicateId;
      checkbox.disabled = this.templateSyncLoading || (checkbox.checked ? false : (!descriptor.valid || descriptor.duplicateId || selectedCount >= MAX_SESSION_TEMPLATE_COUNT));
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) this.selectedTemplateIds.add(descriptor.templateId);
        else this.selectedTemplateIds.delete(descriptor.templateId);
        if (liveHost) this.liveTemplateSelectionDirty = true;
        else void this.persistCampaignTemplateSelection();
        void this.render();
      });
      const detail = !descriptor.valid
        ? `${descriptor.templateName} · ${t('Invalid or unreadable Template — unavailable', this.language)}`
        : descriptor.duplicateId
          ? `${descriptor.templateName} · ${descriptor.templateId} · ${t('Duplicate Template ID — resolve in the GM Vault', this.language)}`
          : `${descriptor.templateName} · ${descriptor.diceFieldCount} ${t('Configured Dice Formulas', this.language)} · ${descriptor.templateId}`;
      row.append(checkbox, node('span', !descriptor.valid || descriptor.duplicateId ? 'drt-error-line' : '', detail));
      panel.append(row);
    }
    if (liveHost) {
      const listedIds = new Set(this.templateChoices.map((item) => item.templateId).filter(Boolean));
      for (const missingId of this.selectedTemplateIds) {
        if (listedIds.has(missingId)) continue;
        const row = node('label', 'drt-checkbox-field');
        const checkbox = node('input', 'drt-checkbox') as HTMLInputElement;
        checkbox.type = 'checkbox';
        checkbox.checked = true;
        checkbox.disabled = this.templateSyncLoading;
        checkbox.addEventListener('change', () => {
          if (!checkbox.checked) {
            this.selectedTemplateIds.delete(missingId);
            this.liveTemplateSelectionDirty = true;
            void this.render();
          }
        });
        row.append(checkbox, node('span', 'drt-error-line', `${missingId} · ${t('No longer available in the GM Vault — uncheck to remove', this.language)}`));
        panel.append(row);
      }
    }
    panel.append(node('p', 'drt-muted', t('Duplicate Template IDs cannot be selected. A session can include at most 32 Templates and 2 MB of execution contracts.', this.language)));
    if (liveHost) {
      const apply = button(t(this.templateSyncLoading ? 'Applying trusted Template catalog…' : 'Apply & refresh trusted Templates', this.language), () => { void this.applyTrustedTemplateSelection(); }, 'drt-button drt-button-primary');
      apply.disabled = this.templateSyncLoading || this.selectedTemplateIds.size === 0 || this.selectedTemplateIds.size > MAX_SESSION_TEMPLATE_COUNT;
      panel.append(apply);
    }
    return panel;
  }

  private async applyTrustedTemplateSelection(): Promise<void> {
    if (this.templateSyncLoading) return;
    if (!this.options.hostServer.getSnapshot().running) {
      this.hostError = t('Start the GM host before refreshing the trusted Template catalog.', this.language);
      await this.render();
      return;
    }
    const selectedTemplateIds = [...this.selectedTemplateIds];
    if (selectedTemplateIds.length === 0 || selectedTemplateIds.length > MAX_SESSION_TEMPLATE_COUNT) {
      this.hostError = t('Select between 1 and 32 Templates before applying the trusted catalog.', this.language);
      await this.render();
      return;
    }
    this.templateSyncLoading = true;
    this.hostError = '';
    this.hostNotice = t('Applying trusted Template catalog…', this.language);
    await this.render();
    try {
      const result = await this.options.syncTrustedTemplates(selectedTemplateIds);
      await this.persistCampaignTemplateSelection();
      this.liveTemplateSelectionDirty = false;
      this.hostNotice = `${t('Trusted Template catalog refreshed.', this.language)} ${t('Added', this.language)}: ${result.added}; ${t('Updated', this.language)}: ${result.updated}; ${t('Removed', this.language)}: ${result.removed}; ${t('Character approvals revoked', this.language)}: ${result.revokedProfiles}; ${t('Rest profiles removed', this.language)}: ${result.removedRestProfiles}.`;
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    } finally {
      this.templateSyncLoading = false;
      await this.render();
    }
  }

  private async loadTemplateChoices(force = false): Promise<void> {
    if (this.templateChoicesLoading || (this.templateChoicesAttempted && !force)) return;
    this.templateChoicesLoading = true;
    this.templateChoicesAttempted = true;
    this.templateChoicesError = '';
    this.hostError = '';
    await this.render();
    try {
      const api = this.options.getForgeApi();
      if (!api) throw new Error(this.options.getForgeApiDiagnostic() || t('Install Statblock Forge 0.6.0 or newer to choose session Templates.', this.language));
      const choices = await listAllTemplateRollContractDescriptors(api);
      const validIds = new Set(choices.filter((item) => item.valid && !item.duplicateId).map((item) => item.templateId));
      this.templateChoices = choices;
      this.selectedTemplateIds = new Set([...this.selectedTemplateIds].filter((id) => validIds.has(id)));
      const activeCampaignId = this.options.getActiveCampaignId();
      const activeCampaign = this.options.getCampaigns().find((item) => item.id === activeCampaignId);
      if (activeCampaign && activeCampaign.templateIds.some((id) => !validIds.has(id))) {
        await this.options.saveCampaign({ ...activeCampaign, templateIds: activeCampaign.templateIds.filter((id) => validIds.has(id)) });
      }
      this.templateChoicesLoaded = true;
    } catch (error) {
      this.templateChoicesError = error instanceof Error ? error.message : String(error);
      this.hostError = this.templateChoicesError;
    } finally {
      this.templateChoicesLoading = false;
      await this.render();
    }
  }

  private async startHost(): Promise<void> {
    this.hostError = '';
    this.hostNotice = '';
    try {
      const port = Number(this.hostPort);
      const selectedTemplateIds = [...this.selectedTemplateIds];
      if (selectedTemplateIds.length === 0) throw new Error(t('Choose at least one Template before starting the session.', this.language));
      if (selectedTemplateIds.length > MAX_SESSION_TEMPLATE_COUNT) throw new Error(`Choose no more than ${MAX_SESSION_TEMPLATE_COUNT} Templates.`);
      const relay = this.relayEnabled ? { relayUrl: this.relayUrl, roomId: this.relayRoomId.trim(), agentToken: this.relayAgentToken.trim(), playerToken: this.relayPlayerToken.trim() } : undefined;
      if (relay && (!relay.relayUrl || !relay.roomId || !relay.agentToken || !relay.playerToken)) throw new Error(t('Complete all relay fields or disable the remote relay option.', this.language));
      const online = this.supabaseOnlineEnabled ? { enabled: true, gmDisplayName: this.gmDisplayName.trim() } : undefined;
      if (online && !this.options.isSupabaseConfigured()) throw new Error(t('Configure Supabase in plugin Settings before starting an online session.', this.language));
      if (online && !online.gmDisplayName) throw new Error(t('Enter a GM display name.', this.language));
      const campaignId = this.options.getActiveCampaignId();
      if (campaignId) await this.persistCampaignTemplateSelection();
      await this.options.startHost(online ? 0 : port, online ? false : this.persistHostIdentity, online ? '' : this.hostIdentityPassphrase, selectedTemplateIds, relay, online, campaignId);
      this.hostIdentityPassphrase = '';
      this.hostIdentityPassphraseConfirm = '';
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }

  private async rotateHostIdentity(): Promise<void> {
    this.hostError = '';
    this.hostNotice = '';
    try {
      const fingerprint = await this.options.rotateHostTlsIdentity(this.hostIdentityPassphrase);
      this.hostNoticeFingerprint = fingerprint;
      this.hostNotice = t('Host identity rotated. Start the host and share this new fingerprint with players through a separate trusted channel.', this.language);
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }

  private async stopHost(): Promise<void> {
    this.hostError = '';
    try { await this.options.stopHost(); }
    catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
    await this.render();
  }

  private async connectToHost(): Promise<void> {
    this.joinError = '';
    this.joinBusy = true;
    await this.render();
    try {
      if (!this.joinViaRelay && !this.joinViaSupabase && this.rememberConnection && this.resumePassphrase.trim().length < 12) {
        throw new Error(t('Use a local unlock passphrase with at least 12 characters.', this.language));
      }
      if (this.joinViaSupabase) {
        if (!this.supabaseInviteText.trim()) throw new Error(t('Paste the full invitation provided by the GM.', this.language));
        if (!this.joinName.trim()) throw new Error(t('Enter your display name.', this.language));
        this.options.setResumeCredentialProtection(false, '');
        await this.options.connectViaSupabase(this.supabaseInviteText, this.joinName);
      } else if (this.joinViaRelay) {
        this.options.setResumeCredentialProtection(false, '');
        await this.options.connectViaRelay({
          relayUrl: this.playerRelayUrl,
          roomId: this.playerRelayRoomId.trim(),
          playerToken: this.playerRelayToken.trim(),
          hostPort: Number(this.playerRelayHostPort),
          hostFingerprint: this.joinFingerprint.trim(),
          sessionCode: this.joinCode,
          displayName: this.joinName,
        });
      } else {
        this.options.setResumeCredentialProtection(this.rememberConnection, this.rememberConnection ? this.resumePassphrase : '');
        await this.options.playerClient.connect({ hostUrl: this.joinAddress, sessionCode: this.joinCode, displayName: this.joinName, certificateFingerprint: this.joinFingerprint });
        this.options.clearRelayPlayerConnection();
      }
    } catch (error) {
      this.joinError = error instanceof Error ? error.message : String(error);
    } finally {
      this.joinBusy = false;
    }
    await this.render();
  }

  private async reconnectToHost(): Promise<void> {
    this.joinError = '';
    const current = this.options.playerClient.getSnapshot();
    if (!current.hostUrl || !current.resumeToken) {
      this.joinError = t('No reconnection token is available.', this.language);
      await this.render();
      return;
    }
    try {
      if (this.joinViaSupabase) {
        if (!this.supabaseInviteText.trim()) throw new Error(t('Paste the full invitation provided by the GM.', this.language));
        await this.options.resumeViaSupabase(this.supabaseInviteText, current.resumeToken, this.joinName || 'Player');
      } else if (this.joinViaRelay) {
        // Relay-specific invite details are still held in the view, not in the
        // direct-host resume credential store. Do not persist a loopback URL.
        this.options.setResumeCredentialProtection(false, '');
        await this.options.resumeViaRelay({
          relayUrl: this.playerRelayUrl,
          roomId: this.playerRelayRoomId.trim(),
          playerToken: this.playerRelayToken.trim(),
          hostPort: Number(this.playerRelayHostPort),
          hostFingerprint: this.joinFingerprint.trim() || current.certificateFingerprint || '',
          resumeToken: current.resumeToken,
        });
      } else {
        if (this.rememberConnection && this.resumePassphrase.trim().length >= 12) this.options.setResumeCredentialProtection(true, this.resumePassphrase);
        await this.options.playerClient.resume(current.hostUrl, current.resumeToken, (this.joinFingerprint.trim() || current.certificateFingerprint) ?? undefined);
        this.options.clearRelayPlayerConnection();
      }
    } catch (error) {
      this.joinError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }

  private async resumeSavedConnection(): Promise<void> {
    this.joinError = '';
    try {
      if (this.savedCredentialPassphrase.trim().length < 12) throw new Error(t('Use a local unlock passphrase with at least 12 characters.', this.language));
      await this.options.resumeSavedConnection(
        this.savedCredentialPassphrase,
        this.savedResumeHostUrl.trim() || undefined,
        this.savedResumeFingerprint.trim() || undefined,
      );
      this.resumePassphrase = this.savedCredentialPassphrase;
      this.rememberConnection = true;
      this.savedCredentialPassphrase = '';
    } catch (error) {
      this.joinError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }

  private async forgetSavedConnection(): Promise<void> {
    try {
      await this.options.clearSavedResumeCredential();
      this.joinError = '';
    } catch (error) {
      this.joinError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }

  private async copyText(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      this.hostError = t('Could not access the clipboard.', this.language);
      await this.render();
    }
  }

  private async persistCampaignTemplateSelection(): Promise<void> {
    const campaignId = this.options.getActiveCampaignId();
    if (!campaignId) return;
    const campaign = this.options.getCampaigns().find((item) => item.id === campaignId);
    if (!campaign) return;
    await this.options.saveCampaign({ ...campaign, templateIds: [...this.selectedTemplateIds] });
  }

  private renderCampaigns(root: HTMLElement): void {
    const snapshot = this.options.hostServer.getSnapshot();
    if (!this.templateChoicesAttempted && !this.templateChoicesLoading) void this.loadTemplateChoices();
    const campaigns = this.options.getCampaigns();
    const activeId = this.options.getActiveCampaignId();
    const create = makePanel(t('Create a campaign', this.language), t('Campaigns keep their own player roster, preselected Templates and separate dice log on the GM computer.', this.language));
    const nameInput = node('input', 'drt-input') as HTMLInputElement;
    nameInput.type = 'text'; nameInput.maxLength = 80; nameInput.value = this.newCampaignName;
    nameInput.placeholder = t('Campaign name', this.language);
    nameInput.addEventListener('input', () => { this.newCampaignName = nameInput.value; });
    create.append(fieldLabel(t('Campaign name', this.language), nameInput));
    create.append(button(t('Create campaign', this.language), () => {
      void (async () => {
        try {
          const campaign = await this.options.createCampaign(this.newCampaignName);
          this.newCampaignName = '';
          this.selectedTemplateIds.clear();
          this.appliedCampaignTemplateId = campaign.id;
          this.hostError = '';
          await this.options.setActiveCampaignId(campaign.id);
        } catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
        await this.render();
      })();
    }, 'drt-button drt-button-primary'), 'drt-actions-row');
    root.append(create);

    const list = makePanel(t('Campaign library', this.language));
    if (campaigns.length === 0) list.append(node('p', 'drt-muted', t('No campaigns have been created yet.', this.language)));
    for (const campaign of campaigns) {
      const row = node('div', 'drt-campaign-row');
      const summary = node('div', 'drt-campaign-summary');
      summary.append(node('strong', '', campaign.name));
      summary.append(node('span', 'drt-muted', `${campaign.players.length} ${t('players', this.language)} · ${campaign.templateIds.length} ${t('Templates', this.language)} · ${campaign.diceLog.length} ${t('rolls', this.language)}`));
      row.append(summary);
      const choose = button(activeId === campaign.id ? t('Selected campaign', this.language) : t('Select campaign', this.language), () => {
        if (snapshot.running && activeId !== campaign.id) { this.hostError = t('Stop the current host before switching campaigns.', this.language); void this.render(); return; }
        void (async () => {
          await this.options.setActiveCampaignId(campaign.id);
          this.appliedCampaignTemplateId = campaign.id;
          this.selectedTemplateIds = new Set(campaign.templateIds);
          this.hostError = '';
          await this.render();
        })();
      }, `drt-button drt-button-small${activeId === campaign.id ? ' is-active' : ''}`);
      choose.disabled = snapshot.running && activeId !== campaign.id;
      row.append(choose);
      list.append(row);
    }
    root.append(list);
    const campaign = campaigns.find((item) => item.id === activeId);
    if (!campaign) return;

    const details = makePanel(`${t('Campaign settings', this.language)} · ${campaign.name}`, t('Choose the Templates enabled when hosting this campaign and maintain its player roster.', this.language));
    const useButton = button(t('Use campaign for next session', this.language), () => {
      void (async () => {
        if (snapshot.running) { this.hostError = t('Stop the current host before changing the campaign for a new session.', this.language); await this.render(); return; }
        await this.options.setActiveCampaignId(campaign.id);
        this.selectedTemplateIds = new Set(campaign.templateIds);
        this.appliedCampaignTemplateId = campaign.id;
        this.activeTab = 'session'; this.sessionMode = 'host';
        await this.render();
      })();
    }, 'drt-button drt-button-primary drt-campaign-use-next');
    useButton.disabled = snapshot.running;
    details.append(useButton);
    const selectedTemplates = node('div', 'drt-campaign-template-list');
    if (this.templateChoicesLoading) selectedTemplates.append(node('p', 'drt-muted', t('Loading Template metadata…', this.language)));
    else if (this.templateChoicesError) selectedTemplates.append(node('p', 'drt-error-line', this.templateChoicesError));
    else if (!this.templateChoicesLoaded) selectedTemplates.append(node('p', 'drt-muted', t('Load the Template list to configure this campaign.', this.language)));
    else {
      for (const descriptor of this.templateChoices) {
        const label = node('label', 'drt-checkbox-field');
        const check = node('input', 'drt-checkbox') as HTMLInputElement;
        check.type = 'checkbox';
        check.checked = campaign.templateIds.includes(descriptor.templateId);
        check.disabled = !descriptor.valid || descriptor.duplicateId || snapshot.running;
        check.addEventListener('change', () => {
          void (async () => {
            const nextIds = new Set(campaign.templateIds);
            if (check.checked) nextIds.add(descriptor.templateId); else nextIds.delete(descriptor.templateId);
            const next = { ...campaign, templateIds: [...nextIds] };
            await this.options.saveCampaign(next);
            this.selectedTemplateIds = new Set(next.templateIds);
            this.appliedCampaignTemplateId = campaign.id;
            await this.render();
          })();
        });
        const text = !descriptor.valid || descriptor.duplicateId
          ? `${descriptor.templateName} · ${t('Unavailable', this.language)}`
          : `${descriptor.templateName} · ${descriptor.templateId}`;
        label.append(check, node('span', '', text));
        selectedTemplates.append(label);
      }
    }
    details.append(node('h4', 'drt-subtitle', t('Preconfigured Templates', this.language)), selectedTemplates);

    details.append(node('h4', 'drt-subtitle', t('Campaign players', this.language)));
    const playerList = node('div', 'drt-campaign-player-list');
    if (campaign.players.length === 0) playerList.append(node('p', 'drt-muted', t('No players have been added to this campaign yet.', this.language)));
    for (const player of campaign.players) {
      const line = node('div', 'drt-campaign-row');
      line.append(node('span', '', player.displayName));
      if (player.playerId) line.append(node('span', 'drt-muted', t('Linked to a session player', this.language)));
      line.append(button(t(player.returnCodeHash ? 'Regenerate campaign entry code' : 'Generate campaign entry code', this.language), () => {
        void (async () => {
          try {
            const code = await this.options.issueCampaignReturnCode(campaign.id, player.id);
            this.issuedCampaignReturnCodes.set(player.id, code);
            this.hostError = '';
          } catch (error) { this.hostError = error instanceof Error ? error.message : String(error); }
          await this.render();
        })();
      }, 'drt-button drt-button-small'));
      const issuedCode = this.issuedCampaignReturnCodes.get(player.id);
      if (issuedCode) {
        const codeWrap = node('div', 'drt-campaign-return-code');
        const codeText = node('textarea', 'drt-input') as HTMLTextAreaElement;
        codeText.rows = 3; codeText.readOnly = true; codeText.value = issuedCode;
        codeWrap.append(codeText);
        codeWrap.append(button(t('Copy campaign entry code', this.language), () => { void this.copyText(issuedCode); }, 'drt-button drt-button-small'));
        codeWrap.append(node('p', 'drt-muted', t('Generate a fresh code for each hosted session. The code restores this roster entry and replaces the normal invitation and manual approval.', this.language)));
        line.append(codeWrap);
      }
      line.append(button(t('Remove', this.language), () => {
        void this.options.removeCampaignPlayer(campaign.id, player.id).then(() => this.render());
      }, 'drt-button drt-button-small drt-button-danger'));
      playerList.append(line);
    }
    details.append(playerList);
    const addPlayerInput = node('input', 'drt-input') as HTMLInputElement;
    addPlayerInput.type = 'text'; addPlayerInput.maxLength = 64; addPlayerInput.value = this.newCampaignPlayerName;
    addPlayerInput.placeholder = t('Player display name', this.language);
    addPlayerInput.addEventListener('input', () => { this.newCampaignPlayerName = addPlayerInput.value; });
    details.append(fieldLabel(t('Add player', this.language), addPlayerInput));
    details.append(button(t('Add player to campaign', this.language), () => {
      void (async () => {
        const displayName = this.newCampaignPlayerName.trim();
        if (!displayName) return;
        await this.options.addCampaignPlayer(campaign.id, { id: randomUUID(), displayName, addedAt: Date.now() });
        this.newCampaignPlayerName = '';
        await this.render();
      })();
    }, 'drt-button'));
    const addConnected = button(t('Add connected session players', this.language), () => {
      void (async () => {
        for (const player of snapshot.players) {
          await this.options.addCampaignPlayer(campaign.id, { id: randomUUID(), playerId: player.playerId, displayName: player.displayName, addedAt: Date.now() });
        }
        await this.render();
      })();
    }, 'drt-button drt-button-small');
    addConnected.disabled = snapshot.players.length === 0;
    details.append(addConnected, infoDisclosure(t('Campaign entry codes identify returning players and authorize their admission; ordinary session invitations still require GM approval.', this.language), 'warning'));

    if (this.hostError) details.append(node('p', 'drt-error-line', this.hostError));
    const footer = node('div', 'drt-actions-row');
    footer.append(button(t('Delete campaign', this.language), () => {
      void (async () => {
        if (snapshot.running) { this.hostError = t('Stop the current host before deleting a campaign.', this.language); await this.render(); return; }
        const confirmationMessage = t('Delete campaign confirmation', this.language).replace('{campaign}', campaign.name);
        const confirmed = typeof window === 'undefined' || window.confirm(confirmationMessage);
        if (!confirmed) return;
        await this.options.deleteCampaign(campaign.id);
        this.selectedTemplateIds.clear();
        this.appliedCampaignTemplateId = null;
        await this.render();
      })();
    }, 'drt-button drt-button-danger'));
    details.append(footer);
    root.append(details);
  }

  private renderLog(root: HTMLElement): void {
    const hostSnapshot = this.options.hostServer.getSnapshot();
    const hostIsRunning = hostSnapshot.running;
    const activeCampaign = this.options.getCampaigns().find((item) => item.id === this.options.getActiveCampaignId()) ?? null;
    const hostEntries = this.options.hostServer.getRollLog();
    const sessionEntries = hostIsRunning || hostEntries.length > 0 ? hostEntries : this.options.playerClient.getRollLog();
    const entries = activeCampaign && (hostIsRunning || this.sessionMode === 'host') ? activeCampaign.diceLog : sessionEntries;
    const restEntries = activeCampaign && (hostIsRunning || this.sessionMode === 'host') ? [] : (hostIsRunning || this.options.hostServer.getRestLog().length > 0
      ? this.options.hostServer.getRestLog() : this.options.playerClient.getRestLog());
    const description = activeCampaign && (hostIsRunning || this.sessionMode === 'host')
      ? `${t('Campaign log', this.language)} · ${activeCampaign.name}`
      : hostIsRunning
        ? t('Host view: includes public, private and GM-only rolls, plus committed Rest events.', this.language)
        : t('Player view: includes public rolls, your own private rolls and shared Rest events.', this.language);
    const card = makePanel(t('Roll Log', this.language), description);
    const timeline = [
      ...entries.map((entry) => ({ createdAt: entry.createdAt, playerId: entry.playerId, playerName: entry.playerName, kind: 'roll' as const, value: entry })),
      ...restEntries.map((entry) => ({ createdAt: entry.createdAt, playerId: entry.playerId, playerName: entry.playerName, kind: 'rest' as const, value: entry })),
    ];
    const filters = node('div', 'drt-roll-log-filters');
    const participants = getRollLogParticipants(timeline, t('GM', this.language));
    const actorFilterAvailable = this.rollLogActorFilter === 'all'
      || this.rollLogActorFilter === 'gm'
      || participants.some((participant) => this.rollLogActorFilter === `player:${participant.playerId}`);
    if (!actorFilterAvailable) this.rollLogActorFilter = 'all';
    const actorSelect = node('select', 'drt-select') as HTMLSelectElement;
    actorSelect.append(option('all', t('All participants', this.language)));
    for (const participant of participants) {
      actorSelect.append(option(participant.playerId === 'gm' ? 'gm' : `player:${participant.playerId}`, participant.playerName));
    }
    actorSelect.value = this.rollLogActorFilter;
    actorSelect.addEventListener('change', () => {
      this.rollLogActorFilter = actorSelect.value as RollLogActorFilter;
      void this.render();
    });
    const sortSelect = node('select', 'drt-select') as HTMLSelectElement;
    sortSelect.append(
      option('newest', t('Newest first', this.language)),
      option('oldest', t('Oldest first', this.language)),
    );
    sortSelect.value = this.rollLogSortOrder;
    sortSelect.addEventListener('change', () => {
      this.rollLogSortOrder = sortSelect.value as RollLogSortOrder;
      void this.render();
    });
    filters.append(
      fieldLabel(t('Participant', this.language), actorSelect),
      fieldLabel(t('Sort by time', this.language), sortSelect),
    );
    card.append(filters);
    if (timeline.length === 0) card.append(node('p', 'drt-muted', activeCampaign
      ? t('No rolls have been recorded for this campaign yet.', this.language)
      : t('No rolls or Rest events have been recorded in this session yet.', this.language)));
    const visibleTimeline = filterAndSortRollLog(timeline, this.rollLogActorFilter, this.rollLogSortOrder);
    if (timeline.length > 0 && visibleTimeline.length === 0) {
      card.append(node('p', 'drt-muted', t('No log entries match these filters.', this.language)));
    }
    for (const item of visibleTimeline) {
      if (item.kind === 'roll') card.append(this.renderRollEntry(item.value));
      else card.append(this.renderRestLogEntry(item.value));
    }
    root.append(card);
  }

  private renderRollEntry(entry: SharedRollLogEntry): HTMLElement {
    const item = node('article', 'drt-roll-entry');
    const heading = node('div', 'drt-roll-entry-heading');
    const identity = node('div', 'drt-roll-entry-identity');
    const primaryText = getRollLogPrimaryText(entry);
    identity.append(node('strong', '', primaryText.kind === 'label'
      ? `${entry.characterName} · ${primaryText.text}`
      : entry.characterName));
    identity.append(node('span', 'drt-muted', `${entry.playerName} · ${new Date(entry.createdAt).toLocaleTimeString()}`));
    const total = node('strong', 'drt-roll-total', String(entry.result.total));
    heading.append(identity, total);
    item.append(heading);
    if (entry.result.postRoll) {
      const remaining = entry.result.postRoll.remainingDice;
      const summarySuffix = Number.isSafeInteger(remaining) ? ` · ${t('Remaining dice', this.language)}: ${remaining}` : '';
      const netSuffix = entry.result.postRoll.netSuccesses !== entry.result.postRoll.successes
        ? ` · ${t('Net result', this.language)}: ${entry.result.postRoll.netSuccesses}` : '';
      item.append(node('p', 'drt-roll-postroll-summary', `${t('Post-roll successes', this.language)}: ${entry.result.postRoll.successes}${netSuffix}${summarySuffix}`));
      const colorLegend = node('details', 'drt-roll-postroll-color-legend');
      colorLegend.append(node('summary', '', t('Color legend', this.language)));
      const colorLegendItems: Array<[string, string]> = [
        ['is-success', 'Success'], ['is-critical-success', 'Critical success'],
        ['is-messy', 'Messy critical'], ['is-clean', 'Clean critical'],
        ['is-failure', 'Failure'], ['is-critical-failure', 'Critical failure'], ['is-bestial', 'Bestial failure'],
        ['is-matched', 'Matched / grouped'], ['is-consumed', 'Consumed'],
        ['is-protected', 'Protected'], ['is-modified', 'Modified'], ['is-filtered', 'Filtered out'],
      ];
      const colorLegendContent = node('div', 'drt-roll-postroll-color-legend-items');
      for (const [className, text] of colorLegendItems) colorLegendContent.append(node('span', `drt-roll-postroll-color-legend-item ${className}`, t(text, this.language)));
      colorLegend.append(colorLegendContent);
      item.append(colorLegend);
      const criticalRules = entry.result.postRoll.rules.filter((rule) => rule.type === 'critical-outcomes');
      const criticalSuccesses = criticalRules.reduce((sum, rule) => sum + (rule.criticalSuccessDice ?? 0), 0);
      const criticalFailures = criticalRules.reduce((sum, rule) => sum + (rule.criticalFailureDice ?? 0), 0);
      if (criticalSuccesses || criticalFailures) {
        const classifications = node('div', 'drt-roll-postroll-classifications');
        const hasMessy = criticalRules.some((rule) => (rule.criticalSuccessDice ?? 0) > 0 && (rule.groupName ?? '').toLocaleLowerCase().match(/messy|bagunç/));
        const hasClean = criticalRules.some((rule) => (rule.criticalSuccessDice ?? 0) > 0 && (rule.groupName ?? '').toLocaleLowerCase().match(/clean|limpo/));
        const hasBestial = criticalRules.some((rule) => (rule.criticalFailureDice ?? 0) > 0 && (rule.groupName ?? '').toLocaleLowerCase().includes('bestial'));
        if (hasMessy) classifications.append(node('span', 'drt-roll-postroll-classification is-messy', t('Messy critical', this.language)));
        if (hasClean) classifications.append(node('span', 'drt-roll-postroll-classification is-clean', t('Clean critical', this.language)));
        if (criticalSuccesses && !hasMessy && !hasClean) classifications.append(node('span', 'drt-roll-postroll-classification is-success', t('Critical success', this.language)));
        if (hasBestial) classifications.append(node('span', 'drt-roll-postroll-classification is-bestial', t('Bestial failure', this.language)));
        else if (criticalFailures) classifications.append(node('span', 'drt-roll-postroll-classification is-failure', t('Critical failure', this.language)));
        item.append(classifications);
      }
      const ruleCards = node('div', 'drt-roll-postroll-rules');
      entry.result.postRoll.rules.forEach((rule, ruleIndex) => {
        const card = node('details', 'drt-roll-postroll-rule');
        const heading = node('summary', 'drt-roll-postroll-rule-heading');
        const ruleLabels: Record<string, string> = {
          'success-count': 'Success counting', 'cancel-successes': 'Success and failure cancellation',
          'matching-sets': 'Matching sets', 'sum-combination': 'Sum combinations',
          'total-threshold': 'Total threshold / raises', 'highest-lowest': 'Highest / lowest die', sequence: 'Sequences',
          'critical-outcomes': 'Critical successes and failures', 'result-modifier': 'Result modifier',
        };
        heading.append(node('strong', '', `${t('Rule', this.language)} ${ruleIndex + 1} · ${t(ruleLabels[rule.type] ?? rule.type, this.language)}${rule.cancelled ? ` · ${t('Cancelled', this.language)}` : ''}`));
        const affectedCount = Array.isArray(rule.selectedDiceIndices) ? rule.selectedDiceIndices.length : 0;
        heading.append(node('strong', 'drt-roll-postroll-rule-result', `${rule.successes >= 0 ? '+' : ''}${rule.successes}${affectedCount > 0 ? ` · ${affectedCount} ${t('dice', this.language)}` : ''}`));
        card.append(heading);
        const body = node('div', 'drt-roll-postroll-rule-body');
        body.append(node('p', 'drt-roll-postroll-rule-detail', rule.detail));
        if (Array.isArray(rule.modifications) && rule.modifications.length) {
          const changes = node('div', 'drt-roll-postroll-modifications');
          changes.append(node('span', 'drt-roll-postroll-dice-label', t('Applied changes', this.language)));
          if (typeof rule.baseSuccesses === 'number') {
            changes.append(node('small', 'drt-muted', `${t('Original result', this.language)}: ${rule.baseSuccesses}`));
          }
          for (const modification of rule.modifications) {
            changes.append(node('small', 'drt-muted', modification.detail || `${modification.ruleId}: ${modification.before} → ${modification.after}`));
          }
          body.append(changes);
        }
        if (typeof rule.groupName === 'string' && rule.groupName) {
          body.append(node('small', 'drt-muted drt-roll-postroll-scope', `${t('Group scope', this.language)}: ${rule.groupName}`));
        }
        if (rule.searchStats) {
          const stats = rule.searchStats;
          const status = stats.optimal ? 'Search completed' : 'Search limit reached; result may not be optimal';
          const summary = `${t(status, this.language)} · ${stats.nodes.toLocaleString()} / ${stats.budget.toLocaleString()} nodes`;
          body.append(node('p', stats.optimal ? 'drt-roll-postroll-search is-complete' : 'drt-roll-postroll-search is-limited', summary));
        }
        const outcomeSummary: Array<[string, number | undefined]> = [
          ['Critical successes', rule.criticalSuccessDice],
          ['Normal successes', rule.normalSuccessDice],
          ['Normal failures', rule.failureDice],
          ['Critical failures', rule.criticalFailureDice],
        ];
        const outcomes = node('div', 'drt-roll-postroll-outcomes');
        for (const [label, count] of outcomeSummary) {
          if (Number.isSafeInteger(count) && Number(count) > 0) outcomes.append(node('span', 'drt-roll-postroll-outcome', `${t(label, this.language)}: ${count}`));
        }
        if (outcomes.childElementCount) body.append(outcomes);
        const dieTrace = Array.isArray(rule.dieTrace) ? rule.dieTrace : [];
        if (dieTrace.length) {
          const traceRow = node('div', 'drt-roll-postroll-dice-row is-trace');
          traceRow.append(node('span', 'drt-roll-postroll-dice-label', t('Die decisions', this.language)));
          const traceLabels: Record<string, string> = {
            'filtered-out': 'Filtered out', neutral: 'Neutral', matched: 'Matched', 'not-matched': 'Not matched',
            success: 'Normal successes', failure: 'Normal failures', 'success-and-failure': 'Matched both conditions',
            grouped: 'Grouped', 'not-grouped': 'Not grouped', 'not-selected': 'Not selected', selected: 'Selected',
            'below-threshold': 'Below threshold', 'critical-success': 'Critical successes', 'critical-failure': 'Critical failures', 'group-excluded': 'Outside selected group', 'group-condition-excluded': 'Outside dynamic result condition', 'group-source-excluded': 'Outside previous-rule membership source', 'group-expression-excluded': 'Outside group membership expression',
          };
          for (const trace of dieTrace) {
            const die = entry.result.rolls[trace.dieIndex];
            if (!die) continue;
            const groupSuffix = Number.isSafeInteger(trace.groupIndex) ? ` · ${t('Group', this.language)} ${trace.groupIndex}` : '';
            const protectionSuffix = trace.classificationProtected ? ` · ${t('Protected', this.language)}` : '';
            const prioritySuffix = Number.isSafeInteger(trace.classificationPriority) && trace.classificationPriority >= 0 ? ` · ${t('Priority', this.language)} ${trace.classificationPriority}` : '';
            const traceClassification = ['success', 'critical-success', 'failure', 'critical-failure'].includes(trace.outcome);
            const ruleGroupName = (rule.groupName ?? '').toLocaleLowerCase();
            const isMessy = trace.outcome === 'critical-success' && (ruleGroupName.includes('messy') || ruleGroupName.includes('bagunç'));
            const isClean = trace.outcome === 'critical-success' && (ruleGroupName.includes('clean') || ruleGroupName.includes('limpo'));
            const isBestial = trace.outcome === 'critical-failure' && ruleGroupName.includes('bestial');
            const isModified = /changed from|converted |replaced /i.test(trace.reason);
            const isFiltered = ['filtered-out', 'group-excluded', 'group-condition-excluded', 'group-source-excluded', 'group-expression-excluded'].includes(trace.outcome);
            const chipClasses = [
              'drt-roll-postroll-die-chip', 'is-trace', `is-${trace.outcome}`,
              ...(traceClassification ? [`is-classification-${trace.outcome}`] : []),
              ...(isMessy ? ['is-messy'] : []), ...(isClean ? ['is-clean'] : []), ...(isBestial ? ['is-bestial'] : []),
              ...(trace.consumed ? ['is-consumed'] : []),
              ...(trace.classificationProtected ? ['is-protected'] : []),
              ...(isModified ? ['is-modified'] : []),
              ...(isFiltered ? ['is-filtered'] : []),
              ...(['matched', 'grouped', 'selected'].includes(trace.outcome) ? ['is-matched'] : []),
            ];
            const chip = node('span', chipClasses.join(' '),
              `${die.die}: ${die.value} · ${t(traceLabels[trace.outcome] ?? trace.outcome, this.language)}${groupSuffix}${protectionSuffix}${prioritySuffix}`);
            chip.title = trace.reason;
            traceRow.append(chip);
          }
          if (traceRow.childElementCount > 1) body.append(traceRow);
        }
        const selectedIndices = Array.isArray(rule.selectedDiceIndices) ? rule.selectedDiceIndices : [];
        const consumedIndices = new Set(Array.isArray(rule.consumedDiceIndices) ? rule.consumedDiceIndices : []);
        const selected = selectedIndices.map((index) => entry.result.rolls[index]).filter((die): die is NonNullable<typeof die> => Boolean(die));
        if (selected.length) {
          const selectedRow = node('div', 'drt-roll-postroll-dice-row');
          selectedRow.append(node('span', 'drt-roll-postroll-dice-label', t('Matched dice', this.language)));
          for (const die of selected) {
            const dieIndex = entry.result.rolls.indexOf(die);
            const selectedTrace = rule.dieTrace?.find((trace) => trace.dieIndex === dieIndex);
            const semantic = selectedTrace && ['success', 'critical-success', 'failure', 'critical-failure'].includes(selectedTrace.outcome)
              ? ` is-classification-${selectedTrace.outcome}` : '';
            const chip = node('span', `drt-roll-postroll-die-chip is-matched${semantic}`, `${die.die}: ${die.value}`);
            selectedRow.append(chip);
          }
          body.append(selectedRow);
        }
        const filteredIndices = Array.isArray(rule.filteredOutDiceIndices) ? rule.filteredOutDiceIndices : [];
        if (filteredIndices.length) {
          const filteredRow = node('div', 'drt-roll-postroll-dice-row is-filtered');
          filteredRow.append(node('span', 'drt-roll-postroll-dice-label', t('Filtered out', this.language)));
          for (const index of filteredIndices) {
            const die = entry.result.rolls[index];
            if (!die) continue;
            filteredRow.append(node('span', 'drt-roll-postroll-die-chip is-filtered', `${die.die}: ${die.value}`));
          }
          body.append(filteredRow);
        }
        if (consumedIndices.size) {
          const consumedRow = node('div', 'drt-roll-postroll-dice-row is-consumed');
          consumedRow.append(node('span', 'drt-roll-postroll-dice-label', t('Consumed dice', this.language)));
          for (const index of consumedIndices) {
            const die = entry.result.rolls[index];
            if (!die) continue;
            consumedRow.append(node('span', 'drt-roll-postroll-die-chip is-consumed', `${die.die}: ${die.value}`));
          }
          body.append(consumedRow);
        }
        if (Array.isArray(rule.groups) && rule.groups.length > 0) {
          const groups = node('div', 'drt-roll-postroll-groups');
          rule.groups.forEach((group, groupIndex) => {
            const values = group.map((index) => entry.result.rolls[index]).filter((die): die is NonNullable<typeof die> => Boolean(die));
            if (values.length) groups.append(node('span', 'drt-roll-postroll-group', `${t('Group', this.language)} ${groupIndex + 1}: ${values.map((die) => `${die.die} ${die.value}`).join(' + ')}`));
          });
          if (groups.childElementCount) body.append(groups);
        }
        const consumption = Number.isSafeInteger(rule.consumedDice) && Number.isSafeInteger(rule.remainingDice)
          ? `${t('Consumed dice', this.language)}: ${rule.consumedDice} · ${t('Remaining dice', this.language)}: ${rule.remainingDice}` : '';
        if (consumption) body.append(node('small', 'drt-muted drt-roll-postroll-consumption', consumption));
        card.append(body);
        ruleCards.append(card);
      });
      if (ruleCards.childElementCount) item.append(ruleCards);
    }
    const formulaDisclosure = node('details', 'drt-roll-formula-disclosure');
    formulaDisclosure.append(
      node('summary', '', t('Show formula', this.language)),
      node('code', 'drt-roll-formula', entry.formula),
    );
    item.append(formulaDisclosure);
    const details = entry.result.rolls.map((die) => {
      const flags = [die.rerolled ? 'rerolled' : '', die.exploded ? 'exploded' : '', die.dropped ? 'dropped' : '', die.success ? 'success' : '', die.failure ? 'failure' : ''].filter(Boolean);
      return `${die.die}: ${die.value}${die.label ? ` [${die.label}]` : ''}${flags.length ? ` (${flags.join(', ')})` : ''}`;
    }).join(' · ');
    if (details) item.append(node('p', 'drt-roll-dice', details));
    const meta = node('div', 'drt-roll-entry-meta');
    const visibility = entry.visibility === 'gm-only' ? 'GM only' : entry.visibility === 'private' ? 'Private' : 'Public';
    meta.append(node('span', 'drt-roll-visibility', visibility));
    if (entry.result.modifiers !== 0) meta.append(node('span', 'drt-muted', `Modifiers: ${entry.result.modifiers >= 0 ? '+' : ''}${entry.result.modifiers}`));
    item.append(meta);
    return item;
  }

  private renderRestLogEntry(entry: import('../roll-log/restModel.ts').SharedRestLogEntry): HTMLElement {
    const item = node('article', 'drt-roll-entry drt-rest-log-entry');
    const heading = node('div', 'drt-roll-entry-heading');
    const identity = node('div', 'drt-roll-entry-identity');
    identity.append(node('strong', '', `${entry.characterName} · ${entry.buttonName}`));
    identity.append(node('span', 'drt-muted', `${entry.playerName} · ${new Date(entry.createdAt).toLocaleTimeString()}`));
    heading.append(identity, node('strong', 'drt-rest-log-label', t('Rest', this.language)));
    item.append(heading);
    const changes: string[] = [];
    entry.calculation.resourceChanges.forEach((change) => changes.push(`${change.label}: ${change.from} → ${change.to}/${change.max}`));
    entry.calculation.counterChanges.forEach((change) => changes.push(`${change.label}: ${change.from} → ${change.to}`));
    if (changes.length > 0) {
      const list = node('ul', 'drt-change-list');
      changes.forEach((change) => list.append(node('li', '', change)));
      item.append(list);
    } else item.append(node('p', 'drt-muted', t('No tracked Resource or Counter values changed.', this.language)));
    entry.calculation.formulaRolls.forEach((roll) => item.append(node('code', 'drt-roll-formula', `${roll.label}: ${roll.formula} = ${roll.total}`)));
    if (entry.forOthers) {
      item.append(node('p', 'drt-muted', `${t('For Others', this.language)}: ${entry.forOthers.actionNames.join(', ')} → ${entry.forOthers.targetCharacterName}`));
      const targetChanges: string[] = [];
      entry.forOthers.calculation.resourceChanges.forEach((change) => targetChanges.push(`${change.label}: ${change.from} → ${change.to}/${change.max}`));
      entry.forOthers.calculation.counterChanges.forEach((change) => targetChanges.push(`${change.label}: ${change.from} → ${change.to}`));
      if (targetChanges.length > 0) {
        const list = node('ul', 'drt-change-list');
        targetChanges.forEach((change) => list.append(node('li', '', `${entry.forOthers!.targetCharacterName} — ${change}`)));
        item.append(list);
      }
      entry.forOthers.calculation.formulaRolls.forEach((roll) => item.append(node('code', 'drt-roll-formula', `${entry.forOthers!.targetCharacterName} · ${roll.label}: ${roll.formula} = ${roll.total}`)));
    }
    return item;
  }

  private async renderRest(root: HTMLElement): Promise<void> {
    const api = this.options.getForgeApi();
    if (!api) {
      const unavailable = makePanel(t('Statblock Forge connection', this.language));
      unavailable.append(
        node('p', 'drt-warning', this.options.getForgeApiDiagnostic() || t('The installed Statblock Forge version does not expose the Dice Roll Together integration API yet.', this.language)),
        node('p', 'drt-muted', `${t('Required plugin ID', this.language)}: ${STATBLOCK_FORGE_PLUGIN_ID}`),
        node('p', 'drt-muted', `${t('Required API', this.language)}: ${STATBLOCK_FORGE_API_NAME} v2`),
        node('p', 'drt-muted', t('The Rest interface is ready for the versioned API contract, but it will not read or change character files until Forge exposes that API.', this.language)),
      );
      root.append(unavailable);
      return;
    }

    const service = new RestWorkspaceService(api);
    const loading = node('p', 'drt-muted', t('Loading characters from Statblock Forge…', this.language));
    root.append(loading);
    let characters: RestWorkspaceCharacter[];
    try {
      characters = await service.listCharacters();
      this.restCharacterSourcePathsComplete = characters.every((character) => Boolean(character.sourcePath));
      this.restCharacterSourcePaths = new Set(characters
        .map((character) => character.sourcePath?.replace(/\\/g, '/').replace(/^\/+/, '').toLocaleLowerCase())
        .filter((path): path is string => Boolean(path)));
    } catch (error) {
      root.empty();
      root.append(this.errorPanel(error));
      return;
    }
    root.empty();
    if (characters.length === 0) {
      root.append(makePanel(t('No Forge statblocks found', this.language), t('Create or open a Statblock Forge character, then return here to perform a Rest.', this.language)));
      return;
    }

    const connection = this.options.playerClient.getSnapshot();
    const isConnectedPlayer = connection.state === 'connected' && connection.role === 'player';
    let eligibleCharacters = characters;
    let charactersAwaitingApproval: RestWorkspaceCharacter[] = [];
    const aliasesByLocalId = new Map<string, string>();
    const verifiedAliases = new Set<string>();
    const restApprovedAliases = new Set<string>();
    if (isConnectedPlayer) {
      for (const profile of this.options.playerClient.getVerifiedCharacterProfiles()) verifiedAliases.add(profile.characterId);
      for (const characterId of this.options.playerClient.getApprovedRestCharacterIds()) restApprovedAliases.add(characterId);
      for (const character of characters) {
        try { aliasesByLocalId.set(character.id, await this.options.getCharacterAlias(character.id)); }
        catch { /* An unresolved local alias is never treated as approved. */ }
      }
      // Rest is available only after both independent GM reviews: the character's
      // Template/Fields profile and its current Resources/Counters/Rest state.
      eligibleCharacters = characters.filter((character) => {
        const alias = aliasesByLocalId.get(character.id);
        return Boolean(alias && verifiedAliases.has(alias) && restApprovedAliases.has(alias));
      });
      charactersAwaitingApproval = characters.filter((character) => !eligibleCharacters.some((eligible) => eligible.id === character.id));
    }

    const appendApprovalRequests = (): void => {
      if (!isConnectedPlayer || charactersAwaitingApproval.length === 0) return;
      const approvals = makePanel(
        t('Characters awaiting GM approval', this.language),
        t('Only characters with both a GM-approved character sheet and a GM-approved Rest state appear in the Rest selector. Submit the character sheet first, then request approval for its Resources, Counters and Rest references.', this.language),
      );
      for (const character of charactersAwaitingApproval) {
        const row = node('div', 'drt-profile-proposal');
        const status = node('span', 'drt-muted', '');
        const alias = aliasesByLocalId.get(character.id);
        const hasSheetApproval = Boolean(alias && verifiedAliases.has(alias));
        const hasRestApproval = Boolean(alias && restApprovedAliases.has(alias));
        row.append(node('strong', '', character.name));

        if (!hasSheetApproval) {
          const submission = this.characterProfileSubmissions.get(character.id);
          if (submission) {
            status.textContent = submission.message;
            status.className = submission.state === 'error' ? 'drt-error-line' : submission.state === 'pending' ? 'drt-success-line' : 'drt-muted';
          }
          const submitSheet = button(t('Submit character sheet for GM approval', this.language), () => {
            if (this.characterProfileSubmissions.get(character.id)?.state === 'preparing'
              || this.characterProfileSubmissions.get(character.id)?.state === 'pending') return;
            this.characterProfileSubmissions.set(character.id, { state: 'preparing', message: t('Preparing approval request…', this.language) });
            submitSheet.disabled = true;
            status.textContent = t('Preparing approval request…', this.language);
            void (async () => {
              try {
                const api = this.options.getForgeApi();
                if (!api) throw new Error(t('Connect Statblock Forge 0.6.0 or newer to submit a character profile.', this.language));
                const characterAlias = alias ?? await this.options.getCharacterAlias(character.id);
                const challenge = await this.options.playerClient.requestCharacterVerificationChallenge();
                const proposal = await createCharacterVerificationProposal(api, character.id, characterAlias, challenge);
                await this.options.playerClient.proposeCharacterProfileAndWait(proposal);
                this.characterProfileSubmissions.set(character.id, { state: 'pending', characterAlias, message: t('Character sheet submitted; waiting for GM approval.', this.language) });
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.characterProfileSubmissions.set(character.id, { state: 'error', message });
              }
              await this.render();
            })();
          }, 'drt-button drt-button-small drt-submit-character-approval');
          submitSheet.disabled = submission?.state === 'preparing' || submission?.state === 'pending';
          row.append(submitSheet, status);
        } else if (!hasRestApproval) {
          const requestRest = button(t('Request GM Rest approval', this.language), () => {
            void (async () => {
              requestRest.disabled = true;
              status.textContent = t('Preparing approval request…', this.language);
              try {
                const profile = await service.createRemoteProfile(character.id, character.name);
                const characterAlias = alias ?? await this.options.getCharacterAlias(character.id);
                await this.options.playerClient.syncRestProfile(profile, characterAlias);
                status.textContent = t('Submitted to GM; waiting for Rest approval.', this.language);
              } catch (error) {
                const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
                if (code === 'rest-state-approval-required') {
                  status.textContent = t('Submitted to GM; waiting for Rest approval.', this.language);
                  requestRest.disabled = true;
                } else {
                  status.textContent = error instanceof Error ? error.message : String(error);
                  requestRest.disabled = false;
                }
              }
            })();
          }, 'drt-button drt-button-small');
          row.append(requestRest, status);
        } else {
          row.append(node('span', 'drt-muted', t('This character is not available in the current Rest approval list. Refresh its Rest approval.', this.language)));
          const refreshRest = button(t('Request GM Rest approval', this.language), () => {
            void (async () => {
              refreshRest.disabled = true;
              try {
                const profile = await service.createRemoteProfile(character.id, character.name);
                await this.options.playerClient.syncRestProfile(profile, alias!);
                status.textContent = t('Submitted to GM; waiting for Rest approval.', this.language);
              } catch (error) { status.textContent = error instanceof Error ? error.message : String(error); refreshRest.disabled = false; }
            })();
          }, 'drt-button drt-button-small');
          row.append(refreshRest, status);
        }
        approvals.append(row);
      }
      root.append(approvals);
    };

    if (eligibleCharacters.length === 0) {
      root.append(makePanel(t('No GM-approved characters are available for Rest yet.', this.language), t('A character needs both a GM-approved Template/Fields profile and an approved Rest state for its current Resources, Counters and Rest references before it can be selected.', this.language)));
      appendApprovalRequests();
      return;
    }

    const select = node('select', 'drt-select');
    eligibleCharacters.forEach((character) => select.append(option(character.id, character.name)));
    if (this.restSelectedCharacterId && eligibleCharacters.some((character) => character.id === this.restSelectedCharacterId)) select.value = this.restSelectedCharacterId;
    else { this.restSelectedCharacterId = eligibleCharacters[0]!.id; select.value = this.restSelectedCharacterId; }
    const selectorPanel = makePanel(t('Rest character', this.language), t('Choose which GM-approved local character will receive the Rest changes.', this.language));
    selectorPanel.append(fieldLabel(t('Character', this.language), select));
    root.append(selectorPanel);

    const restMount = node('div', 'drt-rest-mount');
    root.append(restMount);
    let loadSequence = 0;
    const loadSelected = async (): Promise<void> => {
      const sequence = ++loadSequence;
      restMount.empty();
      restMount.append(node('p', 'drt-muted', t('Loading Rest options…', this.language)));
      try {
        const loaded = await service.loadCharacter(select.value);
        if (sequence !== loadSequence) return;
        restMount.empty();
        this.renderCharacterRest(restMount, service, eligibleCharacters, select.value, loaded.buttons, loaded.issues);
      } catch (error) {
        if (sequence !== loadSequence) return;
        restMount.empty();
        restMount.append(this.errorPanel(error));
      }
    };
    select.addEventListener('change', () => { this.restSelectedCharacterId = select.value; void loadSelected(); });
    await loadSelected();
    // Keep approval requests below the Rest selector and its available actions,
    // so players encounter the Rest options first and pending characters second.
    appendApprovalRequests();
  }

  private renderCharacterRest(
    root: HTMLElement,
    service: RestWorkspaceService,
    characters: readonly RestWorkspaceCharacter[],
    characterId: string,
    buttons: readonly RestButton[],
    issues: readonly { path: string; message: string }[],
  ): void {
    if (issues.length > 0) {
      const card = makePanel(t('Invalid Rest configuration', this.language), t('The Forge Template has unsupported or invalid Rest definitions. No changes can be made.', this.language));
      issues.forEach((issue) => card.append(node('p', 'drt-error-line', `${issue.path}: ${issue.message}`)));
      root.append(card);
      return;
    }
    if (buttons.length === 0) {
      root.append(makePanel(t('No Rest buttons configured', this.language), t('This character Template does not define any Rest buttons.', this.language)));
      return;
    }

    const character = characters.find((item) => item.id === characterId);
    const definitionSignature = JSON.stringify(buttons);
    const state = getOrCreateRestDraft(
      this.restDraftsByCharacter,
      characterId,
      definitionSignature,
      buttons.map((item) => item.id),
      () => ({
        buttonId: buttons[0]!.id, picks: [], spends: {}, reviewing: false, busy: false,
        definitionSignature, forOthersTargets: [], forOthersTargetsLoaded: false, forOthersTargetsLoading: false,
      }),
    );

    const loadForOthersTargets = async (): Promise<void> => {
      const connection = this.options.playerClient.getSnapshot();
      if (connection.state !== 'connected' || connection.role !== 'player') return;
      if (state.forOthersTargetsLoading) return;
      state.forOthersTargetsLoading = true;
      state.forOthersTargetsError = undefined;
      draw();
      try {
        const sourceAlias = await this.options.getCharacterAlias(characterId);
        state.forOthersTargets = await this.options.playerClient.requestForOthersTargets(sourceAlias);
        state.forOthersTargetsLoaded = true;
      } catch (error) {
        state.forOthersTargetsError = error instanceof Error ? error.message : String(error);
      } finally {
        state.forOthersTargetsLoading = false;
        draw();
      }
    };

    const draw = (): void => {
      root.empty();
      const restSelect = node('select', 'drt-select');
      buttons.forEach((restButton) => restSelect.append(option(restButton.id, restButton.name)));
      restSelect.value = state.buttonId;
      restSelect.disabled = state.busy || Boolean(state.result);
      restSelect.addEventListener('change', () => {
        if (!buttons.some((item) => item.id === restSelect.value)) return;
        state.buttonId = restSelect.value;
        state.picks = [];
        state.spends = {};
        state.reviewing = false;
        state.result = undefined;
        state.idempotencyKey = undefined;
        state.networkProfileSynced = false;
        state.networkCharacterId = undefined;
        state.networkExpectedRevision = undefined;
        state.forOthersTargets = []; state.forOthersTargetsLoaded = false; state.forOthersTargetsError = undefined;
        draw();
      });
      const choosePanel = makePanel(t('Choose a Rest', this.language), t('The available options come directly from this character’s Forge Template.', this.language));
      choosePanel.append(fieldLabel(t('Rest type', this.language), restSelect));
      if (character) choosePanel.append(node('p', 'drt-muted', `${t('Character', this.language)}: ${character.name}`));
      root.append(choosePanel);
      const networkState = this.options.playerClient.getSnapshot();
      const connectionIndicator = node('div', 'drt-inline-status', networkState.state === 'connected' && networkState.role === 'player'
        ? t('Online Rest · GM authority active', this.language)
        : networkState.state === 'connecting' || networkState.state === 'pending'
          ? t('Connection pending · local draft preserved', this.language)
          : t('Offline Rest · local mode', this.language));
      connectionIndicator.dataset.drtLive = 'rest-connection';
      root.append(connectionIndicator);
      if (networkState.state === 'connected' && networkState.role === 'player') {
        root.append(node('p', 'drt-warning', t('Network Rest: the GM host calculates against its approved Rest ledger. Only Rest-related Fields are shared. For Others recipients require GM permission; this alpha records the selected target but does not update the target sheet.', this.language)));
      }

      const buttonDefinition = buttons.find((item) => item.id === state.buttonId)!;
      const choices = buttonDefinition.choices ?? [];
      if (!state.reviewing && !state.result) {
        this.renderDirectRules(root, buttonDefinition);
        for (const choice of choices) this.renderChoice(root, choice, state, draw, {
          targets: state.forOthersTargets ?? [], loading: state.forOthersTargetsLoading === true,
          error: state.forOthersTargetsError, load: () => { void loadForOthersTargets(); },
          network: networkState.state === 'connected' && networkState.role === 'player',
        });
        this.renderSpendInputs(root, buttonDefinition, state, draw);
        const valid = validateRestChoicePicks(choices, state.picks);
        const networkNeedsTarget = networkState.state === 'connected' && networkState.role === 'player'
          && state.picks.some((pick) => pick.forOther === true && !pick.targetCharacterId);
        const footer = node('div', 'drt-actions-row');
        const review = button(t('Review Rest', this.language), () => {
          state.reviewing = true;
          state.error = undefined;
          draw();
        }, 'drt-button drt-button-primary');
        review.disabled = !valid || networkNeedsTarget || state.busy;
        footer.append(review);
        root.append(footer);
        if (!valid) root.append(node('p', 'drt-validation-note', t('Complete the required choices before reviewing this Rest.', this.language)));
        else if (networkNeedsTarget) root.append(node('p', 'drt-validation-note', t('Choose a GM-authorized target for every For Others action.', this.language)));
      } else if (state.reviewing && !state.result) {
        this.renderReview(root, buttonDefinition, state, draw, async () => {
          state.busy = true;
          state.error = undefined;
          draw();
          try {
            const idempotencyKey = state.idempotencyKey ?? (state.idempotencyKey = randomUUID());
            const connection = this.options.playerClient.getSnapshot();
            if (connection.state === 'connected' && connection.role === 'player') {
              if (!state.networkProfileSynced || !state.networkExpectedRevision) {
                const profile = await service.createRemoteProfile(characterId, character?.name ?? characterId);
                const publicCharacterId = await this.options.getCharacterAlias(characterId);
                await this.options.playerClient.syncRestProfile(profile, publicCharacterId);
                state.networkCharacterId = publicCharacterId;
                state.networkExpectedRevision = profile.snapshot.revision;
                state.networkProfileSynced = true;
              }
              const remote = await this.options.playerClient.requestRest({
                characterId: state.networkCharacterId ?? await this.options.getCharacterAlias(characterId),
                restButtonId: state.buttonId,
                picks: state.picks,
                spends: state.spends,
                expectedRevision: state.networkExpectedRevision,
                idempotencyKey,
              });
              state.result = {
                receipt: remote.committed.result.receipt,
                calculation: remote.committed.result.calculation,
                replayed: remote.committed.result.replayed,
                updatedSnapshot: remote.updatedSnapshot,
              };
            } else {
              if (state.networkProfileSynced) {
                throw new Error('This Rest request was already sent to the GM host. Reconnect to the same session and retry with the retained request ID; it must not be executed locally.');
              }
              const result = await service.execute({
                actorId: 'local-player',
                characterId,
                buttonId: state.buttonId,
                picks: state.picks,
                spends: state.spends,
                idempotencyKey,
              });
              state.result = result;
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
              ? error.code
              : null;
            // A prepare rejection is definitive: the host did not create a pending transaction,
            // so the player may edit the choices and submit a fresh request. Timeouts and commit
            // rejections retain the same key/revision; retries must not create a second Rest.
            if (code === 'rest-prepare-rejected' || code === 'rest-profile-rejected' || code === 'rest-state-approval-required') {
              state.idempotencyKey = undefined;
              state.networkProfileSynced = false;
              state.networkCharacterId = undefined;
              state.networkExpectedRevision = undefined;
            }
            state.error = message;
            state.reviewing = true;
          } finally {
            state.busy = false;
            draw();
            if (this.autoRefreshPending) this.refreshScheduler.request();
          }
        });
      } else if (state.result) {
        this.renderResult(root, state.result, () => {
          state.picks = [];
          state.spends = {};
          state.reviewing = false;
          state.result = undefined;
          state.idempotencyKey = undefined;
          state.networkProfileSynced = false;
          state.networkCharacterId = undefined;
          state.networkExpectedRevision = undefined;
          state.error = undefined;
          draw();
        });
      }
      if (state.error) root.append(node('p', 'drt-error-line', state.error));
    };

    draw();
  }

  private renderDirectRules(root: HTMLElement, buttonDefinition: RestButton): void {
    if (buttonDefinition.rules.length === 0) return;
    const card = makePanel(t('Automatic rules', this.language), t('These rules are always applied when this Rest is confirmed.', this.language));
    const list = node('ul', 'drt-rule-list');
    buttonDefinition.rules.forEach((rule) => list.append(node('li', '', describeRule(rule))));
    card.append(list);
    root.append(card);
  }

  private renderChoice(root: HTMLElement, choice: RestChoice, state: { picks: RestChoicePick[]; spends: Record<string, number>; busy: boolean; result?: RestWorkspaceExecuteResult }, redraw: () => void, forOthers: { targets: RestForOthersTarget[]; loading: boolean; error?: string; load: () => void; network: boolean }): void {
    const selected = state.picks.filter((pick) => pick.choice === choice.id);
    const card = makePanel(choice.prompt, `${t('Select', this.language)} ${choice.min}–${choice.max}. ${selected.length} ${t('selected', this.language)}.`);
    const actionList = node('div', 'drt-choice-actions');
    choice.actions.forEach((action) => {
      const row = node('div', 'drt-choice-action');
      const copy = node('div', 'drt-choice-action-copy');
      copy.append(node('strong', '', action.name));
      if (action.text) copy.append(node('p', 'drt-muted', action.text));
      const already = selected.some((pick) => pick.action === action.id);
      const canAdd = selected.length < choice.max && (choice.repeat === true || !already) && !state.busy;
      const add = button(t('Add', this.language), () => {
        state.picks.push({ choice: choice.id, action: action.id });
        for (const key of Object.keys(state.spends)) {
          if (key.startsWith('pick:')) delete state.spends[key];
        }
        redraw();
      }, 'drt-button drt-button-small');
      add.disabled = !canAdd || Boolean(state.result);
      row.append(copy, add);
      actionList.append(row);
    });
    card.append(actionList);

    if (selected.length > 0) {
      const selectedList = node('div', 'drt-selected-picks');
      selected.forEach((pick) => {
        const index = state.picks.indexOf(pick);
        const action = choice.actions.find((item) => item.id === pick.action);
        const row = node('div', 'drt-selected-pick');
        row.append(node('span', '', `${action?.name ?? pick.action}${pick.forOther ? ` · ${t('For another character', this.language)}` : ''}`));
        if (action?.forOthers && !state.result) {
          const forOther = node('input', 'drt-checkbox') as HTMLInputElement;
          forOther.type = 'checkbox';
          forOther.checked = pick.forOther === true;
          forOther.addEventListener('change', () => {
            state.picks[index] = forOther.checked
              ? { choice: pick.choice, action: pick.action, forOther: true }
              : { choice: pick.choice, action: pick.action };
            if (forOther.checked && forOthers.network) forOthers.load();
            redraw();
          });
          row.append(fieldLabel(t('For another character', this.language), forOther));
          if (pick.forOther === true && forOthers.network) {
            const targetSelect = node('select', 'drt-select') as HTMLSelectElement;
            targetSelect.append(option('', forOthers.loading ? t('Loading authorized targets…', this.language) : t('Select authorized target', this.language)));
            forOthers.targets.forEach((target) => targetSelect.append(option(target.characterId, `${target.characterName} · ${target.playerName}`)));
            targetSelect.value = pick.targetCharacterId ?? '';
            targetSelect.disabled = forOthers.loading || state.busy;
            targetSelect.addEventListener('change', () => {
              state.picks[index] = targetSelect.value
                ? { choice: pick.choice, action: pick.action, forOther: true, targetCharacterId: targetSelect.value }
                : { choice: pick.choice, action: pick.action, forOther: true };
              redraw();
            });
            row.append(fieldLabel(t('Recipient character (GM-authorized)', this.language), targetSelect));
            if (forOthers.error) row.append(node('p', 'drt-error-line', forOthers.error));
            if (!forOthers.loading && forOthers.targets.length === 0) {
              row.append(node('p', 'drt-warning', t('The GM has not authorized any compatible target characters for this source character.', this.language)));
              row.append(button(t('Refresh targets', this.language), forOthers.load, 'drt-button drt-button-small'));
            }
          } else if (pick.forOther === true) {
            row.append(node('p', 'drt-muted', t('Forge records this as intended for another character; local Rest does not edit another sheet.', this.language)));
          }
        }
        const remove = button('×', () => {
          state.picks.splice(index, 1);
          for (const key of Object.keys(state.spends)) {
            if (key.startsWith('pick:')) delete state.spends[key];
          }
          redraw();
        }, 'drt-icon-button');
        remove.disabled = state.busy || Boolean(state.result);
        row.append(remove);
        selectedList.append(row);
      });
      card.append(selectedList);
    }
    root.append(card);
  }

  private renderSpendInputs(root: HTMLElement, buttonDefinition: RestButton, state: { picks: RestChoicePick[]; spends: Record<string, number>; busy: boolean }, redraw: () => void): void {
    const controls = collectSpendControls(buttonDefinition, state.picks);
    if (controls.length === 0) return;
    const card = makePanel(t('Spend resources', this.language), t('Choose how many units to spend for each selected Spend rule. The engine checks the available balance and rule maximum before committing.', this.language));
    controls.forEach((control) => {
      const input = node('input', 'drt-input') as HTMLInputElement;
      input.type = 'number';
      input.min = '0';
      input.max = String(control.rule.most ?? 1_000_000);
      input.step = '1';
      input.value = String(state.spends[control.ref] ?? 0);
      input.disabled = state.busy;
      input.addEventListener('change', () => {
        const value = Number(input.value);
        state.spends[control.ref] = Number.isSafeInteger(value) && value >= 0 ? Math.min(value, control.rule.most ?? 1_000_000) : 0;
        redraw();
      });
      card.append(fieldLabel(`${control.label}: ${targetName(control.rule.from)} → ${targetName(control.rule.target)} (each ${control.rule.each})`, input));
    });
    root.append(card);
  }

  private renderReview(
    root: HTMLElement,
    buttonDefinition: RestButton,
    state: { picks: RestChoicePick[]; spends: Record<string, number>; busy: boolean; reviewing: boolean; idempotencyKey?: string; error?: string },
    redraw: () => void,
    confirm: () => Promise<void>,
  ): void {
    const card = makePanel(t('Review Rest', this.language), t('Review the rules and choices before applying changes to this character.', this.language));
    card.append(node('h4', 'drt-subheading', buttonDefinition.name));
    const rules = node('ul', 'drt-rule-list');
    buttonDefinition.rules.forEach((rule) => rules.append(node('li', '', describeRule(rule))));
    for (const [pickIndex, pick] of state.picks.entries()) {
      const choice = buttonDefinition.choices?.find((item) => item.id === pick.choice);
      const action = choice?.actions.find((item) => item.id === pick.action);
      if (action) {
        rules.append(node('li', '', `${action.name}${pick.forOther ? ` (${t('for another character', this.language)}${pick.targetCharacterName ? `: ${pick.targetCharacterName}` : ''}; ${t('target-side application is not enabled in this alpha', this.language)})` : ''}`));
        action.rules.forEach((rule) => rules.append(node('li', 'drt-nested-rule', describeRule(rule))));
      }
      void pickIndex;
    }
    card.append(rules);
    const spends = Object.entries(state.spends).filter(([, amount]) => amount > 0);
    if (spends.length > 0) {
      card.append(node('h4', 'drt-subheading', t('Selected spending', this.language)));
      const spendList = node('ul', 'drt-rule-list');
      spends.forEach(([ref, amount]) => spendList.append(node('li', '', `${ref}: ${amount}`)));
      card.append(spendList);
    }
    card.append(node('p', 'drt-warning', t('Dice formulas are rolled only after confirmation. The character state is committed atomically against its current revision.', this.language)));
    if (state.idempotencyKey) card.append(node('p', 'drt-muted', t('This request ID is retained for safe retries. Do not change the selection while its result is uncertain.', this.language)));
    root.append(card);
    const actions = node('div', 'drt-actions-row');
    const back = button(t('Back', this.language), () => { state.reviewing = false; state.idempotencyKey = undefined; redraw(); }, 'drt-button');
    back.disabled = state.busy || Boolean(state.idempotencyKey);
    const confirmButton = button(state.busy ? t('Applying…', this.language) : t('Confirm and execute Rest', this.language), () => { void confirm(); }, 'drt-button drt-button-primary');
    confirmButton.disabled = state.busy;
    actions.append(back, confirmButton);
    root.append(actions);
  }

  private renderResult(root: HTMLElement, result: RestWorkspaceExecuteResult, restart: () => void): void {
    const card = makePanel(t('Rest completed', this.language), result.replayed
      ? t('This request was already committed. The original receipt was returned; no duplicate changes were applied.', this.language)
      : t('The character state was committed successfully.', this.language));
    if (result.calculation.resourceChanges.length > 0) {
      card.append(node('h4', 'drt-subheading', t('Resource changes', this.language)));
      const list = node('ul', 'drt-change-list');
      result.calculation.resourceChanges.forEach((change) => list.append(node('li', '', `${change.label}: ${change.from} → ${change.to} / ${change.max}`)));
      card.append(list);
    }
    if (result.calculation.counterChanges.length > 0) {
      card.append(node('h4', 'drt-subheading', t('Counter changes', this.language)));
      const list = node('ul', 'drt-change-list');
      result.calculation.counterChanges.forEach((change) => list.append(node('li', '', `${change.label} · ${t('row', this.language)} ${change.row}: ${change.from} → ${change.to}`)));
      card.append(list);
    }
    if (result.calculation.formulaRolls.length > 0) {
      card.append(node('h4', 'drt-subheading', t('Formula rolls', this.language)));
      const list = node('ul', 'drt-change-list');
      result.calculation.formulaRolls.forEach((roll) => list.append(node('li', '', `${roll.label}: ${roll.formula} = ${roll.total}`)));
      card.append(list);
    }
    if (!result.updatedSnapshot) card.append(node('p', 'drt-warning', t('The Rest transaction was committed, but the latest character state could not be reloaded. Refresh the character before another Rest.', this.language)));
    if (result.calculation.resourceChanges.length + result.calculation.counterChanges.length + result.calculation.formulaRolls.length === 0) {
      card.append(node('p', 'drt-muted', t('This Rest produced no Resource or Counter changes.', this.language)));
    }
    if (result.calculation.skipped.length > 0) {
      card.append(node('h4', 'drt-subheading', t('Not applied', this.language)));
      result.calculation.skipped.forEach((skip) => card.append(node('p', 'drt-muted', `${skip.label}: ${skip.reason}`)));
    }
    const actions = node('div', 'drt-actions-row');
    actions.append(button(t('Perform another Rest', this.language), restart, 'drt-button drt-button-primary'));
    root.append(card, actions);
  }

  private errorPanel(error: unknown): HTMLElement {
    const panel = makePanel(t('Could not load Rest', this.language));
    panel.append(node('p', 'drt-error-line', error instanceof Error ? error.message : String(error)));
    return panel;
  }
}

