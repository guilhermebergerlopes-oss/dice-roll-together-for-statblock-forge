import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { consumeOwnCustomDicePoolResult } from '../src/roll-log/playerDicePoolPresentation.ts';

function makeEntry(overrides = {}) {
  return {
    eventId: 'event-1',
    requestId: 'request-1',
    playerId: 'player-1',
    playerName: 'Player One',
    characterId: 'character-alias',
    characterName: 'Mira',
    label: 'Attack',
    formula: '1d20+4',
    result: { formula: '1d20+4', rolls: [{ die: 'd20', value: 13, max: 20 }], total: 17, modifiers: 4 },
    visibility: 'public',
    createdAt: 1_800_000_000_000,
    ...overrides,
  };
}

test('a result for the local player custom dice-pool request is claimed once', () => {
  const pending = new Set(['request-1']);
  const result = consumeOwnCustomDicePoolResult({ entry: makeEntry() }, pending, 'player-1');
  assert.equal(result?.result.total, 17);
  assert.equal(pending.has('request-1'), false);
});

test('public rolls from other players do not open this player custom-roll dialog', () => {
  const pending = new Set(['request-1']);
  const result = consumeOwnCustomDicePoolResult({ entry: makeEntry({ requestId: 'other-request', playerId: 'player-2' }) }, pending, 'player-1');
  assert.equal(result, null);
  assert.equal(pending.has('request-1'), true);
});

test('historic replay events do not open a duplicate custom-roll dialog', () => {
  const pending = new Set(['request-1']);
  const result = consumeOwnCustomDicePoolResult({ entry: makeEntry(), replayed: true }, pending, 'player-1');
  assert.equal(result, null);
  assert.equal(pending.has('request-1'), true);
});

test('a mismatched player identity cannot claim a pending custom-roll result', () => {
  const pending = new Set(['request-1']);
  const result = consumeOwnCustomDicePoolResult({ entry: makeEntry({ playerId: 'player-2' }) }, pending, 'player-1');
  assert.equal(result, null);
  assert.equal(pending.has('request-1'), false);
});

test('custom dice-pool requests are tracked and presented through the shared Forge result dialog', async () => {
  const main = await readFile(new URL('../main.ts', import.meta.url), 'utf8');
  const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(view, /requestDicePoolRollAndWait\(/);
  assert.match(view, /onCustomDicePoolRequest\(requestId\)/);
  assert.match(main, /consumeOwnCustomDicePoolResult\(/);
  assert.match(main, /event\.messageType === 'roll\.accepted' && event\.payload\.visibility === 'gm-only'/);
  assert.match(main, /this\.presentForgeDiceRollResult\(api, presentationPath, entry\.characterName, entry\.label, entry\)/);
  assert.match(main, /new Notice\(`\$\{entry\.label\}: \$\{entry\.result\.total\}/);
});


test('host presents custom dice-pool results to the GM through Forge for every visibility', async () => {
  const main = await readFile(new URL('../main.ts', import.meta.url), 'utf8');
  const server = await readFile(new URL('../src/server/localSessionServer.ts', import.meta.url), 'utf8');
  assert.match(server, /presentation: 'custom-dice-pool' \}\);/);
  assert.match(main, /event\.type === 'roll-created' && event\.presentation === 'custom-dice-pool'[\s\S]*?this\.presentCustomDicePoolResult\(event\.entry\)/);
  assert.match(main, /const presentationPath = localCharacterId \?\? `dice-roll-together:custom-pool:\$\{entry\.eventId\}`/);
});
