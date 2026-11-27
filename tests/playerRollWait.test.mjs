import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerSessionClient } from '../src/client/playerSessionClient.ts';

class FakeWebSocket {
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = FakeWebSocket.OPEN;
  sent = [];
  send(value) { this.sent.push(String(value)); }
  close() { this.readyState = FakeWebSocket.CLOSED; }
}

function makeConnectedClient() {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket;
  const client = new PlayerSessionClient();
  const socket = new FakeWebSocket();
  client.socket = socket;
  client.snapshot = {
    state: 'connected', hostUrl: 'ws://127.0.0.1:8765/ws', certificateFingerprint: null,
    requestId: null, playerId: 'player-1', role: 'player', resumeToken: 'r'.repeat(40),
    reason: null, notice: null, campaignRosterMember: false, campaignRequiresCharacterApproval: false,
  };
  return { client, socket, restore: () => { globalThis.WebSocket = previous; } };
}

function makeEntry(requestId) {
  return {
    eventId: 'event-1', requestId, playerId: 'player-1', playerName: 'Player One',
    characterId: 'character-alias', characterName: 'Mira', label: 'Attack', formula: '1d20+4',
    result: { formula: '1d20+4', rolls: [{ die: 'd20', value: 13, max: 20 }], total: 17, modifiers: 4 },
    visibility: 'public', createdAt: 1_800_000_000_000,
  };
}

const request = {
  characterId: 'character-alias', characterName: 'Mira', label: 'Attack',
  dicePool: { 20: 1 }, modifier: 4, visibility: 'public',
};

test('manual dice-pool wait resolves only when the matching GM result arrives', async () => {
  const { client, socket, restore } = makeConnectedClient();
  try {
    let requestId = '';
    let settled = false;
    const resultPromise = client.requestDicePoolRollAndWait(request, (id) => { requestId = id; });
    resultPromise.then(() => { settled = true; });
    await Promise.resolve();
    assert.ok(requestId);
    assert.equal(settled, false);
    const sent = JSON.parse(socket.sent[0]);
    assert.equal(sent.type, 'dice.pool.request');
    assert.equal(sent.messageId, requestId);

    client.handleMessage(JSON.stringify({
      protocol: 1, type: 'roll.result', messageId: 'server-event', sentAt: Date.now(),
      payload: { entry: makeEntry(requestId) },
    }));
    const entry = await resultPromise;
    assert.equal(entry.result.total, 17);
    assert.equal(settled, true);
  } finally { client.disconnect(); restore(); }
});

test('GM-only dice-pool wait ends on host acceptance without revealing the result', async () => {
  const { client, socket, restore } = makeConnectedClient();
  try {
    let requestId = '';
    const resultPromise = client.requestDicePoolRollAndWait({ ...request, visibility: 'gm-only' }, (id) => { requestId = id; });
    await Promise.resolve();
    assert.ok(socket.sent.length === 1);
    client.handleMessage(JSON.stringify({
      protocol: 1, type: 'roll.accepted', messageId: 'server-ack', sentAt: Date.now(),
      payload: { requestId, eventId: 'event-1', visibility: 'gm-only' },
    }));
    assert.equal(await resultPromise, null);
  } finally { client.disconnect(); restore(); }
});

test('manual dice-pool wait rejects immediately when the GM rejects the request', async () => {
  const { client, restore } = makeConnectedClient();
  try {
    let requestId = '';
    const resultPromise = client.requestDicePoolRollAndWait(request, (id) => { requestId = id; });
    await Promise.resolve();
    client.handleMessage(JSON.stringify({
      protocol: 1, type: 'request.rejected', messageId: 'server-reject', sentAt: Date.now(),
      payload: { requestId, reason: 'The GM rejected the roll.' },
    }));
    await assert.rejects(resultPromise, /The GM rejected the roll/);
  } finally { client.disconnect(); restore(); }
});

test('manual dice-pool wait rejects when the connection drops while waiting', async () => {
  const { client, restore } = makeConnectedClient();
  try {
    const resultPromise = client.requestDicePoolRollAndWait(request);
    await Promise.resolve();
    client.disconnect();
    await assert.rejects(resultPromise, /connection changed before the GM returned the dice-pool result/);
  } finally { restore(); }
});

test('GM-only approved Field roll ends on host acceptance without exposing its result', async () => {
  const { client, socket, restore } = makeConnectedClient();
  try {
    const promise = client.requestVerifiedDiceFieldRollAndWait({
      characterId: '123e4567-e89b-42d3-a456-426614174000', characterName: 'Mira', fieldKey: 'attack',
      sourceRevision: 'revision-1', templateId: 'template-1', referenceValues: {}, visibility: 'gm-only',
    });
    await Promise.resolve();
    const requestId = JSON.parse(socket.sent[0]).messageId;
    client.handleMessage(JSON.stringify({
      protocol: 1, type: 'roll.accepted', messageId: 'server-ack', sentAt: Date.now(),
      payload: { requestId, eventId: 'event-1', visibility: 'gm-only' },
    }));
    assert.equal(await promise, null);
  } finally { client.disconnect(); restore(); }
});

test('both player roll entry points and Forge statblock clicks use a blocking GM-wait screen', async () => {
  const { readFile } = await import('node:fs/promises');
  const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  const main = await readFile(new URL('../main.ts', import.meta.url), 'utf8');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.equal((view.match(/showRollWaitingOverlay\(/g) ?? []).length, 2);
  assert.match(view, /requestVerifiedDiceFieldRollAndWait\(/);
  assert.match(view, /requestDicePoolRollAndWait\(/);
  assert.match(main, /showRollWaitingOverlay\(/);
  assert.match(main, /finally\s*\{\s*closeWaiting\?\.\(\);/);
  assert.match(css, /\.drt-roll-wait-overlay\s*\{/);
  assert.match(css, /@keyframes drt-roll-wait-spin/);
});
