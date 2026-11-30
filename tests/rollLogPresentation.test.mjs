import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getRollLogPrimaryText, isSharedRollLogEntry } from '../src/roll-log/model.ts';

test('Roll Log prefers a non-empty Field label over the formula', () => {
  assert.deepEqual(
    getRollLogPrimaryText({ label: 'Strength Check', formula: '2d20kh1+4' }),
    { kind: 'label', text: 'Strength Check' },
  );
});

test('Roll Log falls back to the formula when the label is empty', () => {
  assert.deepEqual(
    getRollLogPrimaryText({ label: '', formula: '2d20kh1+4' }),
    { kind: 'formula', text: '2d20kh1+4' },
  );
});

test('Roll Log treats whitespace-only labels as missing', () => {
  assert.deepEqual(
    getRollLogPrimaryText({ label: '   ', formula: '1d20+3' }),
    { kind: 'formula', text: '1d20+3' },
  );
});


test('Roll Log keeps the formula in a collapsed disclosure for every roll', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /node\('details', 'drt-roll-formula-disclosure'\)/);
  assert.match(source, /node\('summary', '', t\('Show formula', this\.language\)\)/);
  assert.match(source, /node\('code', 'drt-roll-formula', entry\.formula\)/);
  assert.doesNotMatch(source, /formulaDisclosure\.open\s*=\s*true/);
});

test('Roll Log has English and Brazilian Portuguese formula disclosure labels', async () => {
  const source = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(source, /'Show formula': \{ en: 'Show formula', 'pt-BR': 'Mostrar fórmula' \}/);
});

test('Roll Log displays the GM-evaluated Post-Roll success result and its rule detail', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /entry\.result\.postRoll\.successes/);
  assert.match(source, /entry\.result\.postRoll\.rules\.map/);
  const localization = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(localization, /'Post-roll successes': \{ en: 'Post-roll successes', 'pt-BR': 'Sucessos pós-rolagem' \}/);
});


test('Roll Log validates Post-Roll result summaries before accepting shared entries', () => {
  const entry = {
    eventId: 'event-1', requestId: 'request-1', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Attack', formula: '2d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '2d10', total: 12, rolls: [],
      postRoll: { successes: 4, netSuccesses: 4, diceCount: 2, rules: [
        { id: 'double-tens', type: 'matching-sets', successes: 4, detail: '1 set(s) of 2 matching 10' },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const tampered = structuredClone(entry);
  tampered.result.postRoll.rules[0].type = 'unknown';
  assert.equal(isSharedRollLogEntry(tampered), false);
});
