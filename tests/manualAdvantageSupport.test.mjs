import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  getManualAdvantageSupport,
  normalizeManualAdvantageSelection,
} from '../src/core/formula/manualAdvantageSupport.ts';

const noSupport = { advantage: false, disadvantage: false };

test('manual advantage and disadvantage are unsupported until an approved Set Dice profile is loaded', () => {
  assert.deepEqual(getManualAdvantageSupport(), noSupport);
  assert.equal(normalizeManualAdvantageSelection('advantage', noSupport), 'none');
  assert.equal(normalizeManualAdvantageSelection('disadvantage', noSupport), 'none');
});

test('only the advantage sides explicitly defined by the Set Dice profile are enabled', () => {
  const advantageOnly = getManualAdvantageSupport({ advantage: { kind: 'keep' } });
  assert.deepEqual(advantageOnly, { advantage: true, disadvantage: false });
  assert.equal(normalizeManualAdvantageSelection('advantage', advantageOnly), 'advantage');
  assert.equal(normalizeManualAdvantageSelection('disadvantage', advantageOnly), 'none');

  const disadvantageOnly = getManualAdvantageSupport({ disadvantage: { kind: 'number', value: 2 } });
  assert.deepEqual(disadvantageOnly, { advantage: false, disadvantage: true });
  assert.equal(normalizeManualAdvantageSelection('advantage', disadvantageOnly), 'none');
  assert.equal(normalizeManualAdvantageSelection('disadvantage', disadvantageOnly), 'disadvantage');
});

test('changing character clears support and the selected advantage side', async () => {
  const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(view, /this\.rollSetDiceAdvantageSupport = \{ advantage: false, disadvantage: false \};[\s\S]*?refreshAdvantageSelect\(\);/);
  assert.match(view, /advantageOption\.disabled = !this\.rollSetDiceAdvantageSupport\.advantage/);
  assert.match(view, /disadvantageOption\.disabled = !this\.rollSetDiceAdvantageSupport\.disadvantage/);
  assert.match(view, /normalizeManualAdvantageSelection\(this\.rollAdvantage, this\.rollSetDiceAdvantageSupport\)/);
});

test('loading a new GM Set Dice profile enables only its declared rules and removes unsupported ones from the roll', async () => {
  const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(view, /this\.rollSetDiceAdvantageSupport = getManualAdvantageSupport\(diceSet\)/);
  assert.match(view, /const supportedAdvantage = normalizeManualAdvantageSelection\(this\.rollAdvantage, this\.rollSetDiceAdvantageSupport\)/);
  assert.match(view, /if \(supportedAdvantage !== 'none'\) options\.advantage = supportedAdvantage/);
});

test('changing or leaving the GM connection clears the previously loaded Set Dice capability', async () => {
  const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(view, /const rollSetDiceSessionKey = isConnectedPlayer[\s\S]*?playerSnapshot\.hostUrl[\s\S]*?playerSnapshot\.certificateFingerprint[\s\S]*?playerSnapshot\.playerId/);
  assert.match(view, /if \(rollSetDiceSessionKey !== this\.rollSetDiceSessionKey\) \{[\s\S]*?this\.rollSetDiceAdvantageSupport = \{ advantage: false, disadvantage: false \};/);
});
