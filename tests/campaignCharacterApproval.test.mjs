import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PlayerSessionClient } from '../src/client/playerSessionClient.ts';
import { isPersistedHostStateV1 } from '../src/server/persistence.ts';
import { PluginDataRepository } from '../src/storage/pluginDataRepository.ts';
import { createHash, randomUUID } from 'node:crypto';
import { campaignSheetApprovalRequired } from '../src/campaigns/approvalPolicy.ts';

const server = await readFile(new URL('../src/server/localSessionServer.ts', import.meta.url), 'utf8');
const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
const messages = await readFile(new URL('../src/server/protocol/messages.ts', import.meta.url), 'utf8');


test('campaign entry code always requires sheet review on first campaign entry, but not on an approved return', () => {
  assert.equal(campaignSheetApprovalRequired({ isCampaignMember: true, isFirstCampaignEntry: true, approvedProfileCount: 1 }), true,
    'an old approved profile from an ordinary session must not bypass first campaign review');
  assert.equal(campaignSheetApprovalRequired({ isCampaignMember: true, isFirstCampaignEntry: false, approvedProfileCount: 1 }), false,
    'a campaign member returning with an approved profile should not need review again');
  assert.equal(campaignSheetApprovalRequired({ isCampaignMember: true, isFirstCampaignEntry: false, approvedProfileCount: 0 }), true,
    'a revoked or missing profile still requires review on return');
  assert.equal(campaignSheetApprovalRequired({ isCampaignMember: false, isFirstCampaignEntry: true, approvedProfileCount: 0 }), false,
    'ordinary session joins do not become campaign approvals');
});

test('campaign entry restores roster admission but requires a GM-approved character for manual pool rolls', () => {
  assert.match(server, /campaignRequiresCharacterApproval:\s*campaignSheetApprovalRequired/);
  assert.match(server, /if \(player\.campaignRosterId && !approvedProfile\)/);
  assert.match(server, /code:\s*'campaign-character-approval-required'/);
  assert.match(server, /this\.verifiedCharacters\.removePlayer\(playerId\)/);
  assert.match(server, /campaignFirstEntry: claimCampaignFirstEntry/);
  assert.match(server, /pending\.campaignRosterId && pending\.campaignFirstEntry/);
  assert.match(messages, /campaignRosterMember\?: boolean; campaignRequiresCharacterApproval\?: boolean/);
});

test('Rest selector is filtered by the GM-approved Rest character IDs and offers a request path for other sheets', () => {
  assert.match(view, /getApprovedRestCharacterIds\(\)/);
  assert.match(view, /eligibleCharacters = characters\.filter/);
  assert.match(view, /charactersAwaitingApproval = characters\.filter/);
  assert.match(view, /syncRestProfile\(profile, characterAlias\)/);
  assert.match(view, /verifiedAliases\.has\(alias\) && restApprovedAliases\.has\(alias\)/);
  assert.match(view, /Submit character sheet for GM approval/);
  assert.match(server, /rest\.approved\.characters/);
});

test('player client consumes authoritative Rest approval lists and individual approvals', () => {
  const client = new PlayerSessionClient();
  const send = (type, payload) => client.handleMessage(JSON.stringify({
    protocol: 1, type, messageId: `test-${type}`, sentAt: Date.now(), payload,
  }));
  const characterId = '123e4567-e89b-42d3-a456-426614174000';
  send('rest.approved.characters', { characterIds: [characterId, '../local/path.md', 'invalid'] });
  assert.deepEqual(client.getApprovedRestCharacterIds(), [characterId]);
  send('rest.state.rejected', { characterId, reason: 'revoked' });
  assert.deepEqual(client.getApprovedRestCharacterIds(), []);
});


test('campaign return-code redemption uses first-entry approval state instead of forcing approval on every re-entry', async () => {
  const persistence = await readFile(new URL('../src/server/persistence.ts', import.meta.url), 'utf8');
  assert.match(server, /private async handleCampaignReturnRequest/);
  assert.match(server, /const result = await this\.campaignReturnCodeHandler\(player\.playerId, player\.displayName, code\)/);
  assert.match(server, /const firstCampaignEntry = result\.firstCampaignEntry === true/);
  assert.match(server, /if \(firstCampaignEntry\) \{/);
  assert.match(server, /player\.campaignRosterId = result\.campaignPlayerId/);
  assert.match(server, /this\.verifiedCharacters\.removePlayer\(player\.playerId\)/);
  assert.match(server, /this\.campaignCharacterApprovalHandler\(owner\.campaignRosterId\)/);
  assert.match(server, /campaignRequiresCharacterApproval,/);
  assert.match(server, /this\.sendApprovedRestCharacterIds\(peer, player\.playerId\)/);
  assert.match(persistence, /campaignRosterId\?: string/);
  const campaignsModel = await readFile(new URL('../src/campaigns/model.ts', import.meta.url), 'utf8');
  assert.match(campaignsModel, /campaignCharacterApprovedAt\?: number/);
  assert.match(persistence, /item\.campaignRosterId !== undefined/);
  assert.match(messages, /campaign\.return\.accepted'[\s\S]{0,240}campaignRequiresCharacterApproval\?: boolean/);
});

test('campaign members cannot submit a Rest state or prepare Rest before their character sheet is GM-approved', () => {
  assert.match(server, /if \(player\.campaignRosterId && !this\.verifiedCharacters\.getApproved\(player\.playerId, incoming\.characterId\)\)/);
  assert.match(server, /if \(player\.campaignRosterId && !this\.verifiedCharacters\.getApproved\(player\.playerId, requestedCharacterId\)\)/);
  assert.match(server, /code: 'campaign-character-approval-required'/);
});

test('player client switches into campaign sheet-approval mode after redeeming a return code post-join', () => {
  const client = new PlayerSessionClient();
  const send = (type, payload) => client.handleMessage(JSON.stringify({
    protocol: 1, type, messageId: `campaign-${type}`, sentAt: Date.now(), payload,
  }));
  send('session.approved', {
    requestId: 'join-1', playerId: 'player-1', resumeToken: 'r'.repeat(48), role: 'player',
    campaignRosterMember: false, campaignRequiresCharacterApproval: false,
  });
  assert.equal(client.getSnapshot().campaignRosterMember, false);
  send('campaign.return.accepted', {
    requestId: 'return-1', campaignId: 'campaign-1', campaignName: 'Test Campaign', playerName: 'Player',
    campaignRosterMember: true, campaignRequiresCharacterApproval: true,
  });
  assert.equal(client.getSnapshot().campaignRosterMember, true);
  assert.equal(client.getSnapshot().campaignRequiresCharacterApproval, true);
});



test('a campaign roster entry requires sheet approval on first link redemption, then preserves it on return', async () => {
  const campaignId = randomUUID();
  const rosterId = randomUUID();
  const previouslyLinkedPlayerId = randomUUID();
  const code = 'ABCDEFGHJKLM';
  const hash = createHash('sha256').update(code, 'utf8').digest('hex');
  let saved = null;
  const seed = {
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
    campaigns: [{
      id: campaignId, name: 'Campaign', createdAt: 1, updatedAt: 1, templateIds: [], diceLog: [],
      players: [{ id: rosterId, displayName: 'Player', playerId: previouslyLinkedPlayerId, returnCodeHash: hash, returnCodeIssuedAt: 1, addedAt: 1 }],
    }],
    activeCampaignId: campaignId,
  };
  const repository = new PluginDataRepository(async () => seed, async (value) => { saved = structuredClone(value); });
  await repository.load();

  const first = await repository.claimCampaignReturnCode(campaignId, code, randomUUID(), 'Player');
  assert.equal(first.firstCampaignEntry, true, 'prior session linkage alone must not count as campaign sheet approval');
  assert.equal(first.previousPlayerId, previouslyLinkedPlayerId);

  await repository.markCampaignCharacterApproved(campaignId, rosterId);
  const returning = await repository.claimCampaignReturnCode(campaignId, code, randomUUID(), 'Player');
  assert.equal(returning.firstCampaignEntry, false, 'after GM sheet approval, future campaign returns must preserve approval');
  assert.ok(saved.campaigns[0].players[0].campaignCharacterApprovedAt > 0);
});


test('legacy campaign returns preserve only approvals linked to the same campaign roster entry', async () => {
  const campaignId = randomUUID();
  const rosterId = randomUUID();
  const playerId = randomUUID();
  const code = 'BCDEFGHJKLMN';
  const hash = createHash('sha256').update(code, 'utf8').digest('hex');
  const base = {
    schemaVersion: 7,
    settings: { language: 'en', supabaseUrl: '', supabasePublicKey: '', customRelayUrl: '' },
    hostState: {
      schemaVersion: 1, savedAt: 2, resumeAvailable: true,
      players: [{ playerId, displayName: 'Player', connectedAt: 1, lastSeenAt: 2, tokenHash: 'a'.repeat(64), processedRollRequestIds: [], campaignRosterId: rosterId }],
      rollLog: [], restAuthority: { version: 4, profiles: [], stateProposals: [], forOthersGrants: [], forOthersPending: [], pending: [], completed: [], log: [] },
      verifiedCharacters: { version: 6, trustedTemplates: [], proposals: [], approved: [{ ownerPlayerId: playerId }] },
    },
    characterAliases: {}, resumeCredential: null, hostTlsIdentity: null,
    supabaseAuthSessions: {}, supabaseHostInvites: {}, supabaseIssuedInvites: {},
    supabaseOutbox: [], supabasePlayerOutbox: [], activeCampaignId: campaignId,
    campaigns: [{ id: campaignId, name: 'Campaign', createdAt: 1, updatedAt: 1, templateIds: [], diceLog: [],
      players: [{ id: rosterId, displayName: 'Player', playerId, returnCodeHash: hash, returnCodeIssuedAt: 1, addedAt: 1 }],
    }],
  };
  let saved = null;
  const repository = new PluginDataRepository(async () => base, async (value) => { saved = structuredClone(value); });
  await repository.load();
  const returning = await repository.claimCampaignReturnCode(campaignId, code, randomUUID(), 'Player');
  assert.equal(returning.firstCampaignEntry, false, 'an already linked campaign player with a persisted approved sheet should not be asked again');
  assert.ok(saved.campaigns[0].players[0].campaignCharacterApprovedAt > 0, 'legacy campaign approval is upgraded to the explicit marker');

  const ordinaryOnly = structuredClone(base);
  delete ordinaryOnly.hostState.players[0].campaignRosterId;
  let ordinarySaved = null;
  const ordinaryRepository = new PluginDataRepository(async () => ordinaryOnly, async (value) => { ordinarySaved = structuredClone(value); });
  await ordinaryRepository.load();
  const firstCampaignEntry = await ordinaryRepository.claimCampaignReturnCode(campaignId, code, randomUUID(), 'Player');
  assert.equal(firstCampaignEntry.firstCampaignEntry, true, 'an ordinary-session approval must not count as a prior campaign approval');
  assert.equal(ordinarySaved.campaigns[0].players[0].campaignCharacterApprovedAt, undefined);
});

test('persisted host state retains the campaign roster identity across host recovery', () => {
  const base = {
    schemaVersion: 1,
    savedAt: Date.now(),
    resumeAvailable: true,
    players: [{
      playerId: '123e4567-e89b-42d3-a456-426614174000',
      displayName: 'Player',
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      tokenHash: 'a'.repeat(64),
      processedRollRequestIds: [],
      campaignRosterId: '123e4567-e89b-42d3-a456-426614174001',
    }],
    rollLog: [],
    restAuthority: { version: 4, profiles: [], stateProposals: [], forOthersGrants: [], forOthersPending: [], pending: [], completed: [], log: [] },
  };
  assert.equal(isPersistedHostStateV1(base), true);
  assert.equal(isPersistedHostStateV1({
    ...base,
    players: [{ ...base.players[0], campaignRosterId: '../not-a-roster-id' }],
  }), false);
});

test('character sheet submission waits for an explicit GM-host persistence acknowledgement', async () => {
  const client = new PlayerSessionClient();
  client.handleMessage(JSON.stringify({
    protocol: 1, type: 'session.approved', messageId: 'session-approved', sentAt: Date.now(),
    payload: { requestId: 'join', playerId: 'player-1', resumeToken: 'r'.repeat(48), role: 'player' },
  }));
  const sent = [];
  client.socket = { readyState: WebSocket.OPEN, send: (raw) => sent.push(JSON.parse(raw)) };
  const proposal = {
    version: 3, characterId: '123e4567-e89b-42d3-a456-426614174000', characterName: 'Test Hero',
    sourceRevision: 'rev-1', templateId: 'test-template', templateFingerprint: 'a'.repeat(64),
    referenceValues: {}, sourceProof: { challengeId: 'challenge', proof: 'proof' },
  };
  let settled = false;
  const pending = client.proposeCharacterProfileAndWait(proposal).then((value) => { settled = true; return value; });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'character.profile.propose');
  await Promise.resolve();
  assert.equal(settled, false, 'the UI must not report a successful submission just because the socket accepted the send');
  client.handleMessage(JSON.stringify({
    protocol: 1, type: 'character.profile.pending', messageId: 'server-pending', sentAt: Date.now(),
    payload: {
      requestId: sent[0].messageId, proposalId: 'proposal-1', characterId: proposal.characterId,
      characterName: proposal.characterName, fieldCount: 2,
    },
  }));
  const acknowledged = await pending;
  assert.deepEqual(acknowledged, { proposalId: 'proposal-1', characterId: proposal.characterId, characterName: 'Test Hero', fieldCount: 2 });
  assert.equal(settled, true);
});

test('character sheet submission surfaces a GM-host rejection instead of silently rerendering', async () => {
  const client = new PlayerSessionClient();
  client.handleMessage(JSON.stringify({
    protocol: 1, type: 'session.approved', messageId: 'session-approved', sentAt: Date.now(),
    payload: { requestId: 'join', playerId: 'player-1', resumeToken: 'r'.repeat(48), role: 'player' },
  }));
  const sent = [];
  client.socket = { readyState: WebSocket.OPEN, send: (raw) => sent.push(JSON.parse(raw)) };
  const proposal = {
    version: 3, characterId: '123e4567-e89b-42d3-a456-426614174000', characterName: 'Test Hero',
    sourceRevision: 'rev-1', templateId: 'test-template', templateFingerprint: 'a'.repeat(64),
    referenceValues: {}, sourceProof: { challengeId: 'challenge', proof: 'proof' },
  };
  const pending = client.proposeCharacterProfileAndWait(proposal);
  client.handleMessage(JSON.stringify({
    protocol: 1, type: 'request.rejected', messageId: 'server-rejected', sentAt: Date.now(),
    payload: { requestId: sent[0].messageId, code: 'profile-proposal-rejected', reason: 'The GM host could not save this approval request.' },
  }));
  await assert.rejects(pending, /could not save this approval request/i);
});

test('sheet approval UI waits for GM receipt and presents persistent preparing/pending/error states', () => {
  assert.match(view, /proposeCharacterProfileAndWait\(proposal\)/);
  assert.match(view, /characterProfileSubmissions/);
  assert.match(view, /Character sheet submitted; waiting for GM approval\./);
  assert.match(view, /GM approved this character sheet\./);
  assert.doesNotMatch(view, /playerClient\.proposeCharacterProfile\(proposal\)/);
});

test('Use campaign for next session is moved to the top and styled as a prominent primary action', async () => {
  const details = view.indexOf("const details = makePanel(`${t('Campaign settings'");
  const useButton = view.indexOf("drt-campaign-use-next", details);
  const templateHeading = view.indexOf("t('Preconfigured Templates'", details);
  assert.ok(details >= 0 && useButton > details && templateHeading > useButton);
  assert.match(view, /details\.append\(useButton\)/);
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.drt-campaign-use-next\s*\{[^}]*width:\s*100%[^}]*font-weight:\s*750/s);
});
