import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalSessionServer } from '../src/server/localSessionServer.ts';

async function withRunningHost(run) {
  const events = [];
  let atlasCalls = 0;
  const server = new LocalSessionServer((event) => events.push(event), null, async () => {
    atlasCalls += 1;
    return null;
  });
  try {
    await server.start({ port: 0, bindAddress: '127.0.0.1' });
    await run({ server, events, getAtlasCalls: () => atlasCalls });
  } finally {
    await server.stop();
  }
}

test('the GM can roll a manual dice pool locally and the result is logged as a GM custom roll', async () => {
  await withRunningHost(async ({ server, events, getAtlasCalls }) => {
    const entry = await server.rollManualDicePoolAsGM({
      requestId: 'gm-custom-public-1', characterId: 'gm', characterName: 'GM', label: 'GM initiative',
      dicePool: { 20: 2 }, modifier: 3, visibility: 'public',
    });
    assert.equal(entry.playerId, 'gm');
    assert.equal(entry.playerName, 'GM');
    assert.equal(entry.label, 'GM initiative');
    assert.equal(entry.formula, '2d20+3');
    assert.equal(entry.visibility, 'public');
    assert.ok(Number.isFinite(entry.result.total));
    assert.ok(server.getRollLog().some((roll) => roll.eventId === entry.eventId));
    const created = events.find((event) => event.type === 'roll-created' && event.entry.eventId === entry.eventId);
    assert.equal(created?.presentation, 'custom-dice-pool');
    assert.equal(getAtlasCalls(), 1);
  });
});

test('GM Only custom pools stay host-local and do not invoke Atlas Local Player View', async () => {
  await withRunningHost(async ({ server, events, getAtlasCalls }) => {
    const entry = await server.rollManualDicePoolAsGM({
      requestId: 'gm-custom-private-1', characterId: 'gm', characterName: 'GM', label: 'Secret roll',
      dicePool: { 6: 3 }, modifier: -1, visibility: 'gm-only',
    });
    assert.equal(entry.visibility, 'gm-only');
    assert.equal(getAtlasCalls(), 0);
    assert.ok(events.some((event) => event.type === 'roll-created' && event.entry.eventId === entry.eventId));
  });
});


test('GM public custom pools are delivered to connected players while GM Only pools are not', async () => {
  await withRunningHost(async ({ server }) => {
    const received = [];
    const peer = { sendJson: (message) => received.push(message) };
    server.players.set('player-1', {
      playerId: 'player-1', displayName: 'Player One', online: true,
      connectedAt: Date.now(), lastSeenAt: Date.now(), tokenHash: '', peer,
      rollTimes: [], processedRollRequestIds: new Set(), restTimes: [],
    });

    const publicEntry = await server.rollManualDicePoolAsGM({
      requestId: 'gm-custom-public-delivery', characterId: 'gm', characterName: 'GM', label: 'Shared check',
      dicePool: { 8: 1 }, visibility: 'public',
    });
    assert.ok(received.some((message) => message.type === 'roll.result' && message.payload.entry.eventId === publicEntry.eventId));

    received.length = 0;
    const privateEntry = await server.rollManualDicePoolAsGM({
      requestId: 'gm-custom-private-delivery', characterId: 'gm', characterName: 'GM', label: 'Hidden check',
      dicePool: { 8: 1 }, visibility: 'gm-only',
    });
    assert.equal(received.some((message) => message.type === 'roll.result' && message.payload.entry.eventId === privateEntry.eventId), false);
  });
});

test('GM custom pools reject Vault paths and rolls without a valid dice pool', async () => {
  await withRunningHost(async ({ server }) => {
    await assert.rejects(server.rollManualDicePoolAsGM({
      requestId: 'gm-custom-path', characterId: '../Characters/Mira.md', characterName: 'Mira',
      dicePool: { 20: 1 }, visibility: 'public',
    }), /request is invalid/);
    await assert.rejects(server.rollManualDicePoolAsGM({
      requestId: 'gm-custom-empty', characterId: 'gm', dicePool: {}, visibility: 'public',
    }), /Add at least one die to the pool/);
  });
});
