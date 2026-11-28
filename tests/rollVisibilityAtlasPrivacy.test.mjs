import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LocalSessionServer } from '../src/server/localSessionServer.ts';

function hostPlayer() {
  return {
    playerId: 'player-1', displayName: 'Player One', online: true,
    connectedAt: Date.now(), lastSeenAt: Date.now(), tokenHash: '', peer: null,
    rollTimes: [], processedRollRequestIds: new Set(), restTimes: [],
  };
}

function rollInput(visibility) {
  return {
    characterId: 'character-1', characterName: 'Mira', label: 'Attack',
    formula: '1d20+4', visibility, sendToAtlas: true,
  };
}

test('private rolls never invoke the Atlas executor or enter the Local Player View', async () => {
  let atlasCalls = 0;
  const server = new LocalSessionServer(() => undefined, null, async () => {
    atlasCalls += 1;
    return null;
  });

  await server.executeRoll(null, hostPlayer(), 'private-roll', rollInput('private'));
  assert.equal(atlasCalls, 0);
  assert.equal(server.getRollLog().at(-1)?.visibility, 'private');
});

test('GM-only rolls never invoke the Atlas executor or enter the Local Player View', async () => {
  let atlasCalls = 0;
  const server = new LocalSessionServer(() => undefined, null, async () => {
    atlasCalls += 1;
    return null;
  });

  await server.executeRoll(null, hostPlayer(), 'gm-only-roll', rollInput('gm-only'));
  assert.equal(atlasCalls, 0);
  assert.equal(server.getRollLog().at(-1)?.visibility, 'gm-only');
});

test('public rolls continue to use the Atlas executor', async () => {
  let atlasCalls = 0;
  const server = new LocalSessionServer(() => undefined, null, async () => {
    atlasCalls += 1;
    return null;
  });

  await server.executeRoll(null, hostPlayer(), 'public-roll', rollInput('public'));
  assert.equal(atlasCalls, 1);
  assert.equal(server.getRollLog().at(-1)?.visibility, 'public');
});

test('Atlas dispatch is guarded at the single shared roll execution boundary', async () => {
  const source = await readFile(new URL('../src/server/localSessionServer.ts', import.meta.url), 'utf8');
  assert.match(source, /const mayPublishToAtlas = input\.sendToAtlas === true && input\.visibility === 'public';/);
  assert.match(source, /result = mayPublishToAtlas && this\.atlasRollExecutor/);
});

test('private result is returned only to the requesting peer while bypassing Atlas', async () => {
  let atlasCalls = 0;
  const sent = [];
  const peer = { sendJson: (message) => sent.push(message) };
  const server = new LocalSessionServer(() => undefined, null, async () => {
    atlasCalls += 1;
    return null;
  });

  await server.executeRoll(peer, hostPlayer(), 'private-peer-roll', rollInput('private'));
  assert.equal(atlasCalls, 0);
  assert.deepEqual(sent.map((message) => message.type), ['roll.accepted', 'roll.result']);
  assert.equal(sent[1].payload.entry.visibility, 'private');
});

test('GM-only result is not returned to the player and bypasses Atlas', async () => {
  let atlasCalls = 0;
  const sent = [];
  const peer = { sendJson: (message) => sent.push(message) };
  const server = new LocalSessionServer(() => undefined, null, async () => {
    atlasCalls += 1;
    return null;
  });

  await server.executeRoll(peer, hostPlayer(), 'gm-only-peer-roll', rollInput('gm-only'));
  assert.equal(atlasCalls, 0);
  assert.deepEqual(sent.map((message) => message.type), ['roll.accepted']);
});


test('custom dice-pool rolls are marked for GM-local result presentation', async () => {
  const events = [];
  let atlasCalls = 0;
  const server = new LocalSessionServer((event) => events.push(event), null, async () => {
    atlasCalls += 1;
    return null;
  });

  await server.executeRoll(null, hostPlayer(), 'custom-pool-private', {
    ...rollInput('private'), presentation: 'custom-dice-pool',
  });

  const event = events.find((item) => item.type === 'roll-created');
  assert.ok(event);
  assert.equal(event.presentation, 'custom-dice-pool');
  assert.equal(event.entry.visibility, 'private');
  assert.equal(atlasCalls, 0);
});

test('GM Only custom dice-pool result is shown to the host but not returned to its player', async () => {
  const events = [];
  const sent = [];
  const peer = { sendJson: (message) => sent.push(message) };
  const server = new LocalSessionServer((event) => events.push(event), null, async () => null);

  await server.executeRoll(peer, hostPlayer(), 'custom-pool-gm-only', {
    ...rollInput('gm-only'), presentation: 'custom-dice-pool',
  });

  const event = events.find((item) => item.type === 'roll-created');
  assert.ok(event);
  assert.equal(event.presentation, 'custom-dice-pool');
  assert.equal(event.entry.visibility, 'gm-only');
  assert.deepEqual(sent.map((message) => message.type), ['roll.accepted']);
});
