import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePostRollRules, isPostRollRules } from '../src/core/formula/postRoll.ts';

const die = (value, extra = {}) => ({ die: 'd10', value, max: 10, ...extra });

test('matching sets can make a pair of tens worth four successes', () => {
  const result = evaluatePostRollRules([die(10), die(10), die(4)], [
    { id: 'double-ten', type: 'matching-sets', matchSize: 2, face: 10, successesPerSet: 4 },
  ]);
  assert.equal(result.successes, 4);
  assert.equal(result.rules[0].successes, 4);
});

test('success count and failure cancellation combine additively', () => {
  const result = evaluatePostRollRules([die(8), die(9), die(2)], [
    { id: 'successes', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'cancel', type: 'cancel-successes', successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, successesPerSuccess: 1, cancelsPerFailure: 1 },
  ]);
  assert.equal(result.successes, 3);
  assert.deepEqual(result.rules.map((rule) => rule.successes), [2, 1]);
});

test('sum combinations use disjoint dice, not reusing a die', () => {
  const result = evaluatePostRollRules([1, 2, 3, 4, 5, 5].map((value) => die(value)), [
    { id: 'tens', type: 'sum-combination', target: 10, successesPerGroup: 1 },
  ]);
  assert.equal(result.successes, 2);
});

test('sum combinations maximize the number of disjoint target groups', () => {
  const result = evaluatePostRollRules([5, 1, 1, 3, 3, 3, 3].map((value) => die(value)), [
    { id: 'sevens', type: 'sum-combination', target: 7, successesPerGroup: 1 },
  ]);
  // The optimal partition uses (3+3+1) twice and leaves the 5 unused.
  assert.equal(result.successes, 2);
});

test('total threshold awards repeated successes for each complete step', () => {
  const result = evaluatePostRollRules([die(5), die(6), die(8)], [
    { id: 'raises', type: 'total-threshold', target: 10, step: 4, successesPerStep: 2 },
  ]);
  assert.equal(result.successes, 6);
});

test('highest and lowest rules inspect the selected active die', () => {
  const result = evaluatePostRollRules([die(2), die(8), die(10)], [
    { id: 'highest', type: 'highest-lowest', pick: 'highest', when: { operator: '>=', value: 10 }, successes: 3 },
    { id: 'lowest', type: 'highest-lowest', pick: 'lowest', when: { operator: '<=', value: 2 }, successes: 1 },
  ]);
  assert.equal(result.successes, 4);
});

test('sequences are counted without reusing dice', () => {
  const result = evaluatePostRollRules([die(1), die(2), die(3), die(3), die(4)], [
    { id: 'run', type: 'sequence', length: 3, direction: 'ascending', successesPerSequence: 2 },
  ]);
  assert.equal(result.successes, 2);
});

test('GM-local Dice Field execution forwards the GM Template rules, not player-supplied rules', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/server/localSessionServer.ts', import.meta.url), 'utf8');
  const gmFieldMethod = source.slice(source.indexOf('async rollDiceFieldAsGM'), source.indexOf('private async executeRoll'));
  assert.match(gmFieldMethod, /field\.postRollRules\?\.length[\s\S]*postRollRules: field\.postRollRules/);
  const playerFieldRoute = source.slice(source.indexOf('const field = trustedTemplate\.diceFields'), source.indexOf('async rollManualDicePoolAsGM'));
  assert.match(playerFieldRoute, /field\.postRollRules\?\.length[\s\S]*postRollRules: field\.postRollRules/);
  assert.doesNotMatch(gmFieldMethod, /input\.postRollRules/);
});

test('rerolled, dropped and negative dice do not count', () => {
  const result = evaluatePostRollRules([
    die(10), die(10, { dropped: true }), die(10, { rerolled: true }), die(10, { negative: true }),
  ], [{ id: 'pair', type: 'matching-sets', matchSize: 2, face: 10, successesPerSet: 4 }]);
  assert.equal(result.successes, 0);
  assert.equal(result.diceCount, 1);
});

test('rule configuration is bounded and rejects malformed entries', () => {
  assert.equal(isPostRollRules([{ id: 'r1', type: 'sum-combination', target: 10, successesPerGroup: 1 }]), true);
  assert.equal(isPostRollRules([{ id: 'r1', type: 'sum-combination', target: 0, successesPerGroup: 1 }]), false);
  assert.equal(isPostRollRules(Array.from({ length: 13 }, (_, i) => ({ id: `r${i}`, type: 'matching-sets', matchSize: 2, face: null, successesPerSet: 1 }))), false);
});
