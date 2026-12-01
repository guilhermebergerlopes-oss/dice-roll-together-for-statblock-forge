import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePostRollRules, isPostRollDieGroups, isPostRollRules, postRollRulesFieldIds } from '../src/core/formula/postRoll.ts';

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
  assert.match(gmFieldMethod, /field\.postRollGroups\?\.length[\s\S]*postRollGroups: field\.postRollGroups/);
  const playerFieldRoute = source.slice(source.indexOf('const field = trustedTemplate\.diceFields'), source.indexOf('async rollManualDicePoolAsGM'));
  assert.match(playerFieldRoute, /field\.postRollRules\?\.length[\s\S]*postRollRules: field\.postRollRules/);
  assert.match(playerFieldRoute, /field\.postRollGroups\?\.length[\s\S]*postRollGroups: field\.postRollGroups/);
  assert.doesNotMatch(gmFieldMethod, /input\.postRollRules/);
  assert.match(source, /evaluatePostRollRules\(result\.rolls, input\.postRollRules, input\.postRollGroups \?\? \[\], input\.fieldValues \?\? \{\}\)/);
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

test('consuming rules remove only the dice they matched before later rules run', () => {
  const result = evaluatePostRollRules([die(5), die(5), die(8), die(2)], [
    { id: 'pair-fives', type: 'matching-sets', matchSize: 2, face: 5, successesPerSet: 1, consumeDice: true },
    { id: 'remaining-successes', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 },
  ]);
  assert.equal(result.rules[0].successes, 1);
  assert.equal(result.rules[0].consumedDice, 2);
  assert.equal(result.rules[0].remainingDice, 2);
  assert.equal(result.rules[1].successes, 1);
  assert.equal(result.successes, 2);
  assert.equal(result.remainingDice, 2);
});

test('non-consuming rules leave dice available to subsequent rules', () => {
  const result = evaluatePostRollRules([die(5), die(5), die(8)], [
    { id: 'pair-fives', type: 'matching-sets', matchSize: 2, face: 5, successesPerSet: 1, consumeDice: false },
    { id: 'all-successes', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 },
  ]);
  assert.equal(result.rules[0].consumedDice, 0);
  assert.equal(result.rules[1].inputDice, 3);
  assert.equal(result.successes, 4);
});

test('rule order changes outcomes when an earlier rule consumes matching dice', () => {
  const dice = [die(5), die(5), die(8)];
  const pairFirst = evaluatePostRollRules(dice, [
    { id: 'pair-fives', type: 'matching-sets', matchSize: 2, face: 5, successesPerSet: 1, consumeDice: true },
    { id: 'count-high', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1, consumeDice: true },
  ]);
  const countFirst = evaluatePostRollRules(dice, [
    { id: 'count-high', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1, consumeDice: true },
    { id: 'pair-fives', type: 'matching-sets', matchSize: 2, face: 5, successesPerSet: 1, consumeDice: true },
  ]);
  assert.equal(pairFirst.successes, 2);
  assert.equal(countFirst.successes, 3);
  assert.equal(pairFirst.rules[1].inputDice, 1);
  assert.equal(countFirst.rules[1].inputDice, 0);
});

test('a rule can use the numeric success output of an earlier rule as an input', () => {
  const result = evaluatePostRollRules([die(6), die(6), die(2)], [
    { id: 'success-output', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'pair-output', type: 'matching-sets', matchSize: 2, face: 6, successesPerSet: { ruleResult: 'success-output' } },
  ]);
  assert.equal(result.rules[0].successes, 2);
  assert.equal(result.rules[1].successes, 2);
  assert.equal(result.successes, 4);
});

test('result references may only point to earlier rules', () => {
  assert.equal(isPostRollRules([
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: { ruleResult: 'later' } },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
  ]), false);
  assert.equal(isPostRollRules([
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: { ruleResult: 'first' } }, successesPerDie: 1 },
  ]), true);
});

test('sum-combination consumption removes exactly the dice used by disjoint groups', () => {
  const result = evaluatePostRollRules([1, 2, 3, 4, 5, 5, 7].map((value) => die(value)), [
    { id: 'sum-ten', type: 'sum-combination', target: 10, successesPerGroup: 1, consumeDice: true },
    { id: 'remaining-seven', type: 'success-count', when: { operator: '=', value: 7 }, successesPerDie: 1 },
  ]);
  assert.equal(result.rules[0].successes, 2);
  assert.equal(result.rules[0].consumedDice, 6);
  assert.equal(result.rules[1].inputDice, 1);
  assert.equal(result.rules[1].successes, 1);
});

test('the trusted Template contract accepts consumption flags and prior-rule references', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/integration/statblock-forge/templateContracts.ts', import.meta.url), 'utf8');
  assert.match(source, /isPostRollRules\(item\.postRollRules, item\.postRollGroups \?\? \[\]\)/);
  const rules = [
    { id: 'one', type: 'success-count', consumeDice: true, when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'two', type: 'total-threshold', target: { ruleResult: 'one' }, step: 1, successesPerStep: 1 },
  ];
  assert.equal(isPostRollRules(rules), true);
});

test('a negative cancellation result can be used by a later comparison', () => {
  const result = evaluatePostRollRules([die(1), die(8)], [
    { id: 'net-cancel', type: 'cancel-successes', successWhen: { operator: '>=', value: 10 }, failureWhen: { operator: '=', value: 1 }, successesPerSuccess: 1, cancelsPerFailure: 2 },
    { id: 'negative-result-check', type: 'highest-lowest', pick: 'highest', when: { operator: '>=', value: { ruleResult: 'net-cancel' } }, successes: 1 },
  ]);
  assert.equal(result.rules[0].successes, -2);
  assert.equal(result.rules[1].successes, 1);
});

test('total-threshold consumption removes the entire contributing pool only when the threshold succeeds', () => {
  const result = evaluatePostRollRules([die(5), die(5), die(1)], [
    { id: 'threshold', type: 'total-threshold', target: 10, step: 5, successesPerStep: 1, consumeDice: true },
    { id: 'after-threshold', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ]);
  assert.equal(result.rules[0].successes, 1);
  assert.equal(result.rules[0].consumedDice, 3);
  assert.equal(result.rules[1].inputDice, 0);
});

test('highest/lowest and sequence rules consume only selected qualifying dice', () => {
  const highest = evaluatePostRollRules([die(5), die(8), die(3)], [
    { id: 'pick-high', type: 'highest-lowest', pick: 'highest', when: { operator: '>=', value: 8 }, successes: 1, consumeDice: true },
    { id: 'count-left', type: 'success-count', when: { operator: '>=', value: 3 }, successesPerDie: 1 },
  ]);
  assert.equal(highest.rules[0].consumedDice, 1);
  assert.equal(highest.rules[1].inputDice, 2);
  const sequence = evaluatePostRollRules([die(1), die(2), die(3), die(5)], [
    { id: 'run', type: 'sequence', length: 3, direction: 'ascending', successesPerSequence: 1, consumeDice: true },
    { id: 'count-left', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ]);
  assert.equal(sequence.rules[0].consumedDice, 3);
  assert.equal(sequence.rules[1].inputDice, 1);
  assert.equal(sequence.rules[1].successes, 1);
});

test('Post-Roll results expose original die indexes, group boundaries and consumption', () => {
  const rolls = [die(5), die(5), die(2), die(8)];
  const result = evaluatePostRollRules(rolls, [
    { id: 'pair-fives', type: 'matching-sets', matchSize: 2, face: 5, successesPerSet: 2, consumeDice: true },
    { id: 'remaining-successes', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
  ]);
  assert.deepEqual(result.rules[0].selectedDiceIndices, [0, 1]);
  assert.deepEqual(result.rules[0].consumedDiceIndices, [0, 1]);
  assert.deepEqual(result.rules[0].groups, [[0, 1]]);
  assert.deepEqual(result.rules[1].selectedDiceIndices, [3]);
  assert.deepEqual(result.rules[1].consumedDiceIndices, []);
  assert.equal(result.successes, 3);
});

test('sum combinations preserve each combination group for detailed presentation', () => {
  const result = evaluatePostRollRules([1, 2, 3, 4, 5, 5].map((value) => die(value)), [
    { id: 'pairs-to-ten', type: 'sum-combination', target: 10, successesPerGroup: 1, consumeDice: true },
  ]);
  const groups = result.rules[0].groups;
  assert.equal(groups.length, 2);
  assert.ok(groups.every((group) => group.reduce((sum, index) => sum + [1, 2, 3, 4, 5, 5][index], 0) === 10));
  assert.equal(new Set(groups.flat()).size, 6);
  assert.deepEqual(result.rules[0].selectedDiceIndices, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(result.rules[0].consumedDiceIndices, [0, 1, 2, 3, 4, 5]);
});

test('critical outcomes classify dice once and apply critical overrides before normal results', () => {
  const result = evaluatePostRollRules([10, 8, 2, 1, 5].map((value) => die(value)), [{
    id: 'outcomes', type: 'critical-outcomes',
    criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 },
    failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
    criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2,
  }]);
  const rule = result.rules[0];
  assert.equal(rule.criticalSuccessDice, 1);
  assert.equal(rule.normalSuccessDice, 1);
  assert.equal(rule.failureDice, 1);
  assert.equal(rule.criticalFailureDice, 1);
  assert.equal(rule.successes, 0);
  assert.deepEqual(rule.groups, [[0], [1], [2], [3]]);
});

test('post-roll filters apply per rule and consumption removes only selected filtered dice', () => {
  const result = evaluatePostRollRules([die(9), { die: 'd6', value: 6, max: 6 }, die(4)], [
    { id: 'filtered', type: 'success-count', when: { operator: '>=', value: 4 }, successesPerDie: 1, dieFilter: { minValue: 8, dieSides: [10] }, consumeDice: true },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 4 }, successesPerDie: 1 },
  ]);
  assert.equal(result.rules[0].consideredDice, 1);
  assert.deepEqual(result.rules[0].filteredOutDiceIndices, [1, 2]);
  assert.deepEqual(result.rules[0].consumedDiceIndices, [0]);
  assert.equal(result.rules[1].inputDice, 2);
  assert.equal(result.rules[1].successes, 2);
});

test('sum combination selection strategies resolve ties deterministically', () => {
  const rolls = [10, 5, 5, 3, 2].map((value) => die(value));
  const evaluate = (selection) => evaluatePostRollRules(rolls, [{ id: 'sum', type: 'sum-combination', target: 10, successesPerGroup: 1, selection }]).rules[0];
  assert.equal(evaluate('fewest-dice').selectedDiceIndices.length, 3);
  assert.equal(evaluate('most-dice').selectedDiceIndices.length, 4);
  assert.deepEqual(evaluate('highest-values').selectedDiceIndices, [0, 1, 2]);
  assert.deepEqual(evaluate('lowest-values').selectedDiceIndices, [0, 2, 3, 4]);
});

test('sequence selection can choose first or last rolled duplicate dice', () => {
  const rolls = [1, 1, 2, 3].map((value) => die(value));
  const evaluate = (selection) => evaluatePostRollRules(rolls, [{ id: 'seq', type: 'sequence', length: 3, direction: 'ascending', successesPerSequence: 1, selection }]).rules[0];
  assert.deepEqual(evaluate('first-rolled').groups, [[0, 2, 3]]);
  assert.deepEqual(evaluate('last-rolled').groups, [[1, 2, 3]]);
});

test('Post-Roll validation rejects invalid filters and invalid strategy names', () => {
  const base = { id: 'valid', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 };
  assert.equal(isPostRollRules([{ ...base, dieFilter: { minValue: 8, maxValue: 2 } }]), false);
  assert.equal(isPostRollRules([{ ...base, dieFilter: { dieSides: [6, 6] } }]), false);
  assert.equal(isPostRollRules([{ id: 'sum', type: 'sum-combination', target: 10, successesPerGroup: 1, selection: 'random' }]), false);
});

test('composite Post-Roll conditions support AND and OR on the GM evaluation engine', () => {
  const rolls = [7, 8, 9, 10].map((value) => die(value));
  const all = evaluatePostRollRules(rolls, [{
    id: 'all-range', type: 'success-count',
    when: { join: 'all', conditions: [{ operator: '>=', value: 8 }, { operator: '<=', value: 9 }] },
    successesPerDie: 1,
  }]);
  const any = evaluatePostRollRules(rolls, [{
    id: 'either-edge', type: 'success-count',
    when: { join: 'any', conditions: [{ operator: '=', value: 7 }, { operator: '=', value: 10 }] },
    successesPerDie: 1,
  }]);
  assert.equal(all.successes, 2);
  assert.equal(any.successes, 2);
});

test('GM validates composite condition references to earlier rule outputs only', () => {
  const rules = [
    { id: 'base', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'next', type: 'success-count', when: { join: 'all', conditions: [{ operator: '>=', value: { ruleResult: 'base' } }, { operator: '>=', value: 8 }, { operator: '<=', value: 10 }] }, successesPerDie: 1 },
  ];
  assert.equal(isPostRollRules(rules), true);
  assert.equal(isPostRollRules([
    { id: 'first', type: 'success-count', when: { join: 'all', conditions: [{ operator: '>=', value: { ruleResult: 'later' } }, { operator: '<=', value: 10 }] }, successesPerDie: 1 },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
  ]), false);
  const result = evaluatePostRollRules([die(9), die(7)], rules);
  assert.equal(result.rules[0].successes, 1);
  assert.equal(result.rules[1].successes, 1);
});

test('GM rejects composite condition groups outside supported bounds', () => {
  const base = { id: 'group', type: 'success-count', successesPerDie: 1 };
  assert.equal(isPostRollRules([{ ...base, when: { join: 'all', conditions: [{ operator: '>=', value: 5 }] } }]), false);
  assert.equal(isPostRollRules([{ ...base, when: { join: 'xor', conditions: [{ operator: '>=', value: 5 }, { operator: '<=', value: 8 }] } }]), false);
  assert.equal(isPostRollRules([{ ...base, when: { join: 'any', conditions: Array.from({ length: 9 }, () => ({ operator: '>=', value: 5 })) } }]), false);
});

test('matching-set group limits select the requested highest-value groups deterministically', () => {
  const result = evaluatePostRollRules([2, 2, 6, 6].map((value) => die(value)), [
    { id: 'one-best-set', type: 'matching-sets', matchSize: 2, face: null, successesPerSet: 3, maxGroups: 1, groupOrder: 'highest-value', consumeDice: true },
  ]);
  assert.equal(result.successes, 3);
  assert.deepEqual(result.rules[0].groups, [[2, 3]]);
  assert.deepEqual(result.rules[0].consumedDiceIndices, [2, 3]);
  assert.deepEqual(result.rules[0].dieTrace.map((trace) => trace.outcome), ['not-grouped', 'not-grouped', 'grouped', 'grouped']);
  assert.equal(result.rules[0].dieTrace[2].groupIndex, 1);
});

test('sequence group limits can prioritize the highest-value sequence', () => {
  const result = evaluatePostRollRules([1, 2, 3, 7, 8, 9].map((value) => die(value)), [
    { id: 'best-run', type: 'sequence', length: 3, direction: 'ascending', successesPerSequence: 2, maxGroups: 1, groupOrder: 'highest-value' },
  ]);
  assert.equal(result.successes, 2);
  assert.deepEqual(result.rules[0].groups, [[3, 4, 5]]);
  assert.equal(result.rules[0].dieTrace[3].outcome, 'grouped');
  assert.equal(result.rules[0].dieTrace[0].outcome, 'not-grouped');
});

test('group limits can use the signed numeric output of an earlier rule', () => {
  const result = evaluatePostRollRules([5, 5, 6, 6, 7, 7].map((value) => die(value)), [
    { id: 'limit-source', type: 'success-count', when: { operator: '>=', value: 7 }, successesPerDie: 1 },
    { id: 'limited-pairs', type: 'matching-sets', matchSize: 2, face: null, successesPerSet: 1, maxGroups: { ruleResult: 'limit-source' }, groupOrder: 'lowest-value' },
  ]);
  assert.equal(result.rules[0].successes, 2);
  assert.equal(result.rules[1].successes, 2);
  assert.deepEqual(result.rules[1].groups, [[0, 1], [2, 3]]);
});

test('critical outcome priority is configurable and every die receives a decision trace', () => {
  const result = evaluatePostRollRules([die(8), die(10), die(5), die(1)], [
    { id: 'priority', type: 'critical-outcomes',
      criticalSuccessWhen: { operator: '>=', value: 8 },
      criticalFailureWhen: { operator: '=', value: 8 },
      successWhen: { operator: '>=', value: 6 },
      failureWhen: { operator: '<=', value: 2 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 3,
      priority: ['critical-failure', 'critical-success', 'failure', 'success'] },
  ]);
  assert.equal(result.rules[0].criticalFailureDice, 1);
  assert.equal(result.rules[0].criticalSuccessDice, 1);
  assert.equal(result.rules[0].failureDice, 1);
  assert.deepEqual(result.rules[0].dieTrace.map((trace) => trace.outcome), ['critical-failure', 'critical-success', 'neutral', 'failure']);
  assert.equal(result.rules[0].dieTrace[0].reason.includes('priority 1'), true);
});

test('Post-Roll validation rejects incomplete outcome priorities and invalid group limits', () => {
  const base = { id: 'critical', type: 'critical-outcomes',
    criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 },
    failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '=', value: 1 },
    criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 };
  assert.equal(isPostRollRules([{ ...base, priority: ['critical-success', 'critical-failure', 'success', 'failure'] }]), true);
  assert.equal(isPostRollRules([{ ...base, priority: ['critical-success', 'critical-failure', 'success'] }]), false);
  assert.equal(isPostRollRules([{ id: 'pairs', type: 'matching-sets', matchSize: 2, face: null, successesPerSet: 1, maxGroups: 0 }]), false);
});

test('sum-combination search returns the best partial result and reports when its node budget is reached', () => {
  const values = Array.from({ length: 30 }, (_, index) => (index * 7) % 9 + 1);
  const result = evaluatePostRollRules(values.map((value) => die(value)), [
    { id: 'bounded-sum', type: 'sum-combination', target: 37, successesPerGroup: 1, searchBudget: 100 },
  ]);
  const stats = result.rules[0].searchStats;
  assert.equal(stats.nodes, 100);
  assert.equal(stats.budget, 100);
  assert.equal(stats.optimal, false);
  assert.ok(result.rules[0].successes >= 0, 'a bounded search must return its best known result rather than throw');
});

test('sum-combination branch bounds prove optimality quickly for regular large pools', () => {
  const result = evaluatePostRollRules(Array.from({ length: 100 }, () => die(1)), [
    { id: 'regular-pool', type: 'sum-combination', target: 5, successesPerGroup: 1, searchBudget: 1000 },
  ]);
  assert.equal(result.rules[0].successes, 20);
  assert.equal(result.rules[0].searchStats.optimal, true);
  assert.ok(result.rules[0].searchStats.nodes < 1000);
});

test('sum-combination validates configurable search-budget bounds', () => {
  const base = { id: 'budget', type: 'sum-combination', target: 10, successesPerGroup: 1 };
  assert.equal(isPostRollRules([{ ...base, searchBudget: 100 }]), true);
  assert.equal(isPostRollRules([{ ...base, searchBudget: 99 }]), false);
  assert.equal(isPostRollRules([{ ...base, searchBudget: 500001 }]), false);
});

test('rules can target a named die-size group while the remaining pool stays intact', () => {
  const groups = [
    { id: 'small-dice', name: 'Small dice', filter: { dieSides: [6] } },
    { id: 'large-dice', name: 'Large dice', filter: { dieSides: [8, 10] } },
  ];
  const result = evaluatePostRollRules([
    { die: 'd6', value: 6, max: 6 }, { die: 'd6', value: 2, max: 6 },
    { die: 'd8', value: 8, max: 8 }, { die: 'd10', value: 3, max: 10 },
  ], [
    { id: 'small-successes', type: 'success-count', groupId: 'small-dice', when: { operator: '>=', value: 5 }, successesPerDie: 1 },
    { id: 'large-successes', type: 'success-count', groupId: 'large-dice', when: { operator: '>=', value: 7 }, successesPerDie: 1 },
  ], groups);
  assert.deepEqual(result.rules.map((rule) => rule.successes), [1, 1]);
  assert.equal(result.rules[0].groupName, 'Small dice');
  assert.deepEqual(result.rules[0].scopeDiceIndices, [0, 1]);
  assert.deepEqual(result.rules[0].dieTrace.map((trace) => trace.outcome), ['matched', 'not-matched', 'group-excluded', 'group-excluded']);
  assert.deepEqual(result.rules[1].scopeDiceIndices, [2, 3]);
  assert.equal(result.remainingDice, 4);
});

test('consumption inside one named group is global and removes overlapping dice from later groups', () => {
  const groups = [
    { id: 'first', name: 'First group', filter: { dieSides: [6] } },
    { id: 'same-dice', name: 'Same dice via notation', filter: { dieNames: ['d6'] } },
  ];
  const result = evaluatePostRollRules([
    { die: 'd6', value: 6, max: 6 }, { die: 'd8', value: 8, max: 8 },
  ], [
    { id: 'consume-six', type: 'success-count', groupId: 'first', when: { operator: '>=', value: 6 }, successesPerDie: 1, consumeDice: true },
    { id: 'count-same-dice', type: 'success-count', groupId: 'same-dice', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ], groups);
  assert.equal(result.rules[0].consumedDice, 1);
  assert.equal(result.rules[1].inputDice, 1);
  assert.equal(result.rules[1].successes, 0);
  assert.deepEqual(result.rules[1].scopeDiceIndices, []);
  assert.equal(result.remainingDice, 1);
});

test('named groups can target exact die names and labels, with the regular die filter intersected', () => {
  const groups = [
    { id: 'fire-label', name: 'Fire label', filter: { dieLabels: ['fire'] } },
  ];
  const result = evaluatePostRollRules([
    { die: 'd6', value: 6, max: 6, label: 'Fire' },
    { die: 'd6', value: 6, max: 6, label: 'Water' },
    { die: 'd8', value: 8, max: 8, label: 'Fire' },
  ], [{ id: 'fire-d6-only', type: 'success-count', groupId: 'fire-label', dieFilter: { dieSides: [6] }, when: { operator: '>=', value: 6 }, successesPerDie: 1 }], groups);
  assert.equal(result.successes, 1);
  assert.deepEqual(result.rules[0].scopeDiceIndices, [0]);
});

test('Post-Roll rules reject unknown group references and malformed group definitions', () => {
  const rule = { id: 'grouped', type: 'success-count', groupId: 'missing', when: { operator: '>=', value: 5 }, successesPerDie: 1 };
  assert.equal(isPostRollRules([rule]), false);
  assert.equal(isPostRollRules([rule], [{ id: 'known', name: 'Known', filter: { dieSides: [6] } }]), false);
  assert.equal(isPostRollRules([rule], [{ id: 'missing', name: 'Missing', filter: { dieSides: [6] } }]), true);
  assert.equal(isPostRollRules([rule], [{ id: 'missing', name: 'Missing', filter: {} }]), false);
});


test('dynamic named groups select dice by rolled value and support compound AND/OR conditions', () => {
  const groups = [{
    id: 'mid-band', name: 'Mid-band results', filter: {},
    resultCondition: { join: 'all', conditions: [
      { operator: '>=', value: 4 }, { operator: '<=', value: 7 },
    ] },
  }];
  const result = evaluatePostRollRules([3, 4, 5, 7, 8].map((value) => die(value)), [
    { id: 'mid-band-successes', type: 'success-count', groupId: 'mid-band', when: { operator: '>=', value: 5 }, successesPerDie: 1, consumeDice: true },
    { id: 'high-results-left', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
  ], groups);

  assert.equal(isPostRollRules([{ id: 'scoped', type: 'success-count', groupId: 'mid-band', when: { operator: '>=', value: 5 }, successesPerDie: 1 }], groups), true);
  assert.deepEqual(result.rules[0].scopeDiceIndices, [1, 2, 3]);
  assert.deepEqual(result.rules[0].selectedDiceIndices, [2, 3]);
  assert.deepEqual(result.rules[0].consumedDiceIndices, [2, 3]);
  assert.deepEqual(result.rules[0].dieTrace.map((trace) => trace.outcome), ['group-condition-excluded', 'not-matched', 'matched', 'matched', 'group-condition-excluded']);
  assert.match(result.rules[0].dieTrace[0].reason, /dynamic result condition/);
  assert.equal(result.rules[1].inputDice, 3);
  assert.equal(result.rules[1].successes, 1);
});

test('dynamic group definitions accept condition-only membership and reject unresolved references', () => {
  const rule = { id: 'dynamic', type: 'success-count', groupId: 'high', when: { operator: '>=', value: 8 }, successesPerDie: 1 };
  assert.equal(isPostRollRules([rule], [{ id: 'high', name: 'High', filter: {}, resultCondition: { operator: '>=', value: 8 } }]), true);
  assert.equal(isPostRollRules([rule], [{ id: 'empty', name: 'Empty', filter: {} }]), false);
  assert.equal(isPostRollRules([rule], [{ id: 'high', name: 'High', filter: {}, resultCondition: { operator: '>=', value: { ruleResult: 'earlier' } } }]), false);
});

test('named groups can be derived from per-die classifications created by an earlier rule', () => {
  const groups = [{
    id: 'prior-successes', name: 'Prior successes', filter: {},
    source: { ruleId: 'classify', mode: 'die-outcome', outcomes: ['critical-success', 'success'] },
  }];
  const result = evaluatePostRollRules([10, 8, 1, 5].map((value) => die(value)), [
    {
      id: 'classify', type: 'critical-outcomes',
      criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 },
      failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2,
    },
    { id: 'count-prior-successes', type: 'success-count', groupId: 'prior-successes', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
  ], groups);
  assert.equal(isPostRollRules([
    { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 }, criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'count-prior-successes', type: 'success-count', groupId: 'prior-successes', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
  ], groups), true);
  assert.equal(result.rules[1].successes, 2);
  assert.deepEqual(result.rules[1].scopeDiceIndices, [0, 1]);
  assert.deepEqual(result.rules[1].dieTrace.map((trace) => trace.outcome), ['matched', 'matched', 'group-source-excluded', 'group-source-excluded']);
});

test('named groups can include or exclude dice selected by an earlier rule', () => {
  const groups = [
    { id: 'selected', name: 'Selected earlier', filter: {}, source: { ruleId: 'first', mode: 'selected' } },
    { id: 'unselected', name: 'Not selected earlier', filter: {}, source: { ruleId: 'first', mode: 'not-selected' } },
  ];
  const result = evaluatePostRollRules([9, 8, 5, 2].map((value) => die(value)), [
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'count-selected', type: 'success-count', groupId: 'selected', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'count-unselected', type: 'success-count', groupId: 'unselected', when: { operator: '<=', value: 5 }, successesPerDie: 1 },
  ], groups);
  assert.deepEqual(result.rules[1].scopeDiceIndices, [0, 1]);
  assert.deepEqual(result.rules[2].scopeDiceIndices, [2, 3]);
  assert.equal(result.rules[1].successes, 2);
  assert.equal(result.rules[2].successes, 2);
});

test('named groups can be gated by an earlier aggregate rule result', () => {
  const group = [{ id: 'passed-check', name: 'Passed check', filter: {}, source: {
    ruleId: 'aggregate', mode: 'rule-result', condition: { operator: '>=', value: 3 },
  } }];
  const result = evaluatePostRollRules([9, 8, 4].map((value) => die(value)), [
    { id: 'aggregate', type: 'total-threshold', target: 10, step: 5, successesPerStep: 1 },
    { id: 'count-in-passed-check', type: 'success-count', groupId: 'passed-check', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
  ], group);
  assert.equal(result.rules[0].successes, 3);
  assert.deepEqual(result.rules[1].scopeDiceIndices, [0, 1, 2]);
  assert.equal(result.rules[1].successes, 2);
});

test('derived groups combine multiple previous-rule sources with AND and OR', () => {
  const orGroups = [{
    id: 'either-outcome', name: 'Either source', filter: {},
    source: { join: 'any', clauses: [
      { ruleId: 'high-values', mode: 'selected' },
      { ruleId: 'low-values', mode: 'selected' },
    ] },
  }];
  const orRules = [
    { id: 'high-values', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'low-values', type: 'success-count', when: { operator: '<=', value: 2 }, successesPerDie: 1 },
    { id: 'count-either', type: 'success-count', groupId: 'either-outcome', when: { operator: '>=', value: 2 }, successesPerDie: 1 },
  ];
  const orResult = evaluatePostRollRules([9, 8, 2, 5].map((value) => die(value)), orRules, orGroups);
  assert.equal(isPostRollRules(orRules, orGroups), true);
  assert.deepEqual(orResult.rules[2].scopeDiceIndices, [0, 1, 2]);
  assert.equal(orResult.rules[2].successes, 3);

  const andGroups = [{
    id: 'intersection', name: 'Intersection', filter: {},
    source: { join: 'all', clauses: [
      { ruleId: 'high-values', mode: 'selected' },
      { ruleId: 'critical-classification', mode: 'die-outcome', outcomes: ['critical-success'] },
    ] },
  }];
  const andRules = [
    { id: 'high-values', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'critical-classification', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 }, criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'count-intersection', type: 'success-count', groupId: 'intersection', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
  ];
  const andResult = evaluatePostRollRules([10, 9, 2].map((value) => die(value)), andRules, andGroups);
  assert.equal(isPostRollRules(andRules, andGroups), true);
  assert.deepEqual(andResult.rules[2].scopeDiceIndices, [0]);
  assert.equal(andResult.rules[2].successes, 1);
});

test('multi-source groups can combine aggregate outputs with per-die outcomes', () => {
  const groups = [{ id: 'qualified', name: 'Qualified', filter: {}, source: {
    join: 'all', clauses: [
      { ruleId: 'critical-classification', mode: 'die-outcome', outcomes: ['critical-success', 'success'] },
      { ruleId: 'success-total', mode: 'rule-result', condition: { operator: '>=', value: 2 } },
    ],
  } }];
  const rules = [
    { id: 'critical-classification', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 }, criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'success-total', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'count-qualified', type: 'success-count', groupId: 'qualified', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
  ];
  const result = evaluatePostRollRules([10, 8, 4, 1].map((value) => die(value)), rules, groups);
  assert.equal(isPostRollRules(rules, groups), true);
  assert.deepEqual(result.rules[2].scopeDiceIndices, [0, 1]);
  assert.equal(result.rules[2].successes, 2);
});

test('multi-source groups reject future, duplicate and unresolved source references while legacy sources remain valid', () => {
  const validRule = { id: 'count', type: 'success-count', groupId: 'derived', when: { operator: '>=', value: 5 }, successesPerDie: 1 };
  const legacy = [{ id: 'derived', name: 'Legacy', filter: {}, source: { ruleId: 'first', mode: 'selected' } }];
  assert.equal(isPostRollRules([{ id: 'first', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 }, validRule], legacy), true);
  const future = [{ id: 'derived', name: 'Future', filter: {}, source: { join: 'any', clauses: [
    { ruleId: 'first', mode: 'selected' }, { ruleId: 'later', mode: 'selected' },
  ] } }];
  assert.equal(isPostRollRules([
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 },
    validRule,
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
  ], future), false);
  const duplicate = [{ id: 'derived', name: 'Duplicate', filter: {}, source: { join: 'all', clauses: [
    { ruleId: 'first', mode: 'selected' }, { ruleId: 'first', mode: 'selected' },
  ] } }];
  assert.equal(isPostRollRules([{ id: 'first', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 }, validRule], duplicate), false);
  const unknownOutput = [{ id: 'derived', name: 'Unknown output', filter: {}, source: { join: 'all', clauses: [
    { ruleId: 'first', mode: 'selected' }, { ruleId: 'first', mode: 'rule-result', condition: { operator: '>=', value: { ruleResult: 'missing' } } },
  ] } }];
  assert.equal(isPostRollRules([{ id: 'first', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 }, validRule], unknownOutput), false);
  const aggregateRange = [{ id: 'derived', name: 'Aggregate range', filter: {}, source: { join: 'all', clauses: [
    { ruleId: 'first', mode: 'rule-result', condition: { operator: '>=', value: 2 } },
    { ruleId: 'first', mode: 'rule-result', condition: { operator: '<=', value: 4 } },
  ] } }];
  assert.equal(isPostRollRules([{ id: 'first', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 }, validRule], aggregateRange), true);
});

test('derived groups reject forward references and aggregate comparisons reject unknown rule results', () => {
  const forwardGroup = [{ id: 'future', name: 'Future', filter: {}, source: { ruleId: 'later', mode: 'selected' } }];
  assert.equal(isPostRollRules([
    { id: 'too-early', type: 'success-count', groupId: 'future', when: { operator: '>=', value: 5 }, successesPerDie: 1 },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
  ], forwardGroup), false);
  const unknownResultGroup = [{ id: 'derived', name: 'Derived', filter: {}, source: {
    ruleId: 'earlier', mode: 'rule-result', condition: { operator: '>=', value: { ruleResult: 'unknown' } },
  } }];
  assert.equal(isPostRollRules([
    { id: 'earlier', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'use-derived', type: 'success-count', groupId: 'derived', when: { operator: '>=', value: 5 }, successesPerDie: 1 },
  ], unknownResultGroup), false);
});


test('derived groups support nested AND/OR expressions and references to other named groups', () => {
  const groups = [
    {
      id: 'critical', name: 'Critical', filter: {},
      source: { ruleId: 'classify', mode: 'die-outcome', outcomes: ['critical-success'] },
    },
    {
      id: 'extreme', name: 'Extreme', filter: {},
      source: {
        join: 'any', clauses: [
          { groupId: 'critical' },
          { join: 'all', clauses: [
            { ruleId: 'classify', mode: 'die-outcome', outcomes: ['critical-failure'] },
            { ruleId: 'select-high', mode: 'selected' },
          ] },
        ],
      },
    },
  ];
  const rules = [
    {
      id: 'classify', type: 'critical-outcomes',
      criticalSuccessWhen: { operator: '>=', value: 10 },
      successWhen: { operator: '>=', value: 7 },
      failureWhen: { operator: '<=', value: 3 },
      criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2,
    },
    { id: 'select-high', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
    { id: 'count-extremes', type: 'success-count', groupId: 'extreme', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ];
  assert.equal(isPostRollDieGroups(groups), true);
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([die(10), die(1), die(8), die(4)], rules, groups);
  assert.equal(result.rules[2].successes, 2);
  assert.deepEqual(result.rules[2].selectedDiceIndices, [0, 1]);
});

test('nested group references reject missing targets, self references and cycles', () => {
  assert.equal(isPostRollDieGroups([{ id: 'a', name: 'A', filter: {}, source: { groupId: 'missing' } }]), false);
  assert.equal(isPostRollDieGroups([{ id: 'a', name: 'A', filter: {}, source: { groupId: 'a' } }]), false);
  assert.equal(isPostRollDieGroups([
    { id: 'a', name: 'A', filter: {}, source: { groupId: 'b' } },
    { id: 'b', name: 'B', filter: {}, source: { join: 'all', clauses: [
      { groupId: 'a' },
      { join: 'any', clauses: [
        { ruleId: 'prior', mode: 'selected' },
        { ruleId: 'prior', mode: 'die-outcome', outcomes: ['success'] },
      ] },
    ] } },
  ]), false);
});

test('nested group expressions reject excessive depth and forward rule references', () => {
  const nested = { join: 'all', clauses: [
    { ruleId: 'prior', mode: 'selected' },
    { join: 'any', clauses: [
      { ruleId: 'prior', mode: 'selected' },
      { join: 'all', clauses: [
        { ruleId: 'prior', mode: 'selected' },
        { join: 'any', clauses: [
          { ruleId: 'prior', mode: 'selected' },
          { join: 'all', clauses: [
            { ruleId: 'prior', mode: 'selected' },
            { ruleId: 'prior', mode: 'not-selected' },
          ] },
        ] },
      ] },
    ] },
  ] };
  assert.equal(isPostRollDieGroups([{ id: 'deep', name: 'Deep', filter: {}, source: nested }]), false);
  const groups = [{ id: 'derived', name: 'Derived', filter: {}, source: { join: 'any', clauses: [
    { ruleId: 'later', mode: 'selected' },
    { join: 'all', clauses: [
      { ruleId: 'first', mode: 'selected' },
      { ruleId: 'first', mode: 'not-selected' },
    ] },
  ] } }];
  const rules = [
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1, groupId: 'derived' },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
  ];
  assert.equal(isPostRollRules(rules, groups), false);
});

test('named groups support safe arithmetic and boolean membership expressions with prior-rule outputs', () => {
  const groups = [{
    id: 'eligible', name: 'Eligible', filter: {},
    expression: 'die.value >= 8 && (ruleOutcome("classify", "critical-success") || ruleResult("classify") >= 2)',
  }];
  const rules = [
    {
      id: 'classify', type: 'critical-outcomes',
      criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 7 },
      failureWhen: { operator: '<=', value: 3 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2,
    },
    { id: 'count-eligible', type: 'success-count', groupId: 'eligible', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ];
  assert.equal(isPostRollDieGroups(groups), true);
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([die(10), die(8), die(5), die(2)], rules, groups);
  assert.deepEqual(result.rules[1].scopeDiceIndices, [0, 1]);
  assert.deepEqual(result.rules[1].selectedDiceIndices, [0, 1]);
  assert.equal(result.rules[1].dieTrace[2].outcome, 'group-expression-excluded');
});

test('group expressions expose die properties, numeric functions, strings and ternaries', () => {
  const groups = [{
    id: 'fire', name: 'Fire dice', filter: {},
    expression: 'die.label == "Fire" && die.value >= floor(die.sides / 2) ? true : false',
  }];
  const rules = [{ id: 'use-fire', type: 'success-count', groupId: 'fire', when: { operator: '>=', value: 5 }, successesPerDie: 1 }];
  assert.equal(isPostRollDieGroups(groups), true);
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([
    die(6, { label: 'Fire' }), die(4, { label: 'Fire' }), die(9, { label: 'Ice' }),
  ], rules, groups);
  assert.deepEqual(result.rules[0].scopeDiceIndices, [0]);
});

test('group expressions can inspect whether an earlier rule selected or consumed each die', () => {
  const groups = [{
    id: 'not-used', name: 'Not used', filter: {},
    expression: '!ruleSelected("first") && !ruleConsumed("first") && ruleSelectedCount("first") >= 1 && ruleRemainingCount("first") == 3',
  }];
  const rules = [
    { id: 'first', type: 'highest-lowest', pick: 'highest', when: { operator: '>=', value: 10 }, successes: 1, consumeDice: true },
    { id: 'not-used-count', type: 'success-count', groupId: 'not-used', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ];
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([die(10), die(8), die(6), die(4)], rules, groups);
  assert.deepEqual(result.rules[1].scopeDiceIndices, [1, 2, 3]);
});

test('group expression dependencies must refer only to earlier rules and expressions reject unsafe syntax', () => {
  const group = (expression) => [{ id: 'derived', name: 'Derived', filter: {}, expression }];
  const first = { id: 'first', type: 'success-count', when: { operator: '>=', value: 5 }, successesPerDie: 1 };
  const later = { id: 'later', type: 'success-count', groupId: 'derived', when: { operator: '>=', value: 1 }, successesPerDie: 1 };
  assert.equal(isPostRollRules([first, later], group('ruleResult("first") >= 1')), true);
  assert.equal(isPostRollRules([later, first], group('ruleResult("first") >= 1')), false);
  assert.equal(isPostRollDieGroups(group('process.env.SECRET == true')), false);
  assert.equal(isPostRollDieGroups(group('die.value / 0 > 1')), false);
  assert.equal(isPostRollDieGroups(group('die.value > 1; globalThis.x = 1')), false);
  assert.equal(isPostRollDieGroups(group('x'.repeat(501))), false);
});

test('group expressions can compare aggregate statistics and set operations over named groups', () => {
  const dice = [9, 8, 4, 3].map((value) => die(value));
  const groups = [
    { id: 'h', name: 'High', filter: { minValue: 8 } },
    { id: 'e', name: 'Even', filter: {}, expression: 'die.value%2==0' },
    {
      id: 'c', name: 'High even overlap', filter: {},
      expression: 'die.value>=8&&groupCount("h")==2&&groupSum("h")==17&&groupAvg("h")==8.5&&groupAverage("h")==8.5&&groupMedian("h")==8.5&&groupMin("h")==8&&groupMax("h")==9&&groupContains("e")&&groupIntersectionCount("h","e")==1&&groupUnionCount("h","e")==3&&groupDifferenceCount("h","e")==1&&groupSymmetricDifferenceCount("h","e")==2&&groupIntersectionSum("h","e")==8&&groupUnionSum("h","e")==21&&groupDifferenceSum("h","e")==9',
    },
  ];
  const result = evaluatePostRollRules(dice, [
    { id: 'overlap-result', type: 'success-count', groupId: 'c', when: { operator: '>=', value: 0 }, successesPerDie: 1 },
  ], groups);
  assert.equal(result.rules[0].successes, 1);
  assert.deepEqual(result.rules[0].selectedDiceIndices, [1]);
});

test('group aggregate expressions reject missing group references and dependency cycles', () => {
  assert.equal(isPostRollDieGroups([
    { id: 'a', name: 'A', filter: {}, expression: 'groupCount("missing") > 0' },
  ]), false);
  assert.equal(isPostRollDieGroups([
    { id: 'a', name: 'A', filter: {}, expression: 'groupCount("b") > 0' },
    { id: 'b', name: 'B', filter: {}, expression: 'groupSum("a") > 0' },
  ]), false);
});

test('group expressions may reference only aggregate results of earlier rules', () => {
  const groups = [{ id: 'dependent', name: 'Dependent', filter: { minValue: 0 }, expression: 'ruleResult("later") >= 1' }];
  assert.equal(isPostRollRules([
    { id: 'first', type: 'success-count', groupId: 'dependent', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ], groups), false);
});

test('group count and sum return zero for empty groups while average and extrema remain undefined', () => {
  const groups = [
    { id: 'empty', name: 'Empty', filter: { minValue: 100 } },
    { id: 'probe', name: 'Probe', filter: {}, expression: 'groupCount("empty") == 0 && groupSum("empty") == 0 && groupContains("empty") == false' },
  ];
  const result = evaluatePostRollRules([die(4), die(7)].map((item) => item), [
    { id: 'probe-rule', type: 'success-count', groupId: 'probe', when: { operator: '>=', value: 0 }, successesPerDie: 1 },
  ], groups);
  assert.equal(result.rules[0].successes, 2);
  assert.equal(isPostRollDieGroups([...groups.slice(0, 1), { id: 'bad', name: 'Bad', filter: {}, expression: 'groupAvg("empty") > 0' }]), true);
});

test('rule numeric inputs can calculate chained modifiers from named-group aggregates and prior rule outputs', () => {
  const groups = [
    { id: 'high-dice', name: 'High dice', filter: { minValue: 8 } },
  ];
  const rules = [
    {
      id: 'high-result', type: 'success-count', groupId: 'high-dice',
      when: { operator: '>=', value: 8 },
      successesPerDie: { expression: 'groupAvg("high-dice") / 2' },
    },
    {
      id: 'scaled-total', type: 'total-threshold',
      target: { expression: 'groupSum("high-dice") - ruleResult("high-result")' },
      step: { expression: 'groupCount("high-dice")' },
      successesPerStep: { expression: 'groupAvg("high-dice") / 4' },
    },
  ];
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([die(9), die(8), die(2)], rules, groups);
  assert.equal(result.rules[0].successes, 8.5);
  assert.equal(result.rules[1].successes, 12.75);
  assert.equal(result.successes, 21.25);
});

test('numeric expressions can drive comparison thresholds and chained scoring values', () => {
  const groups = [{ id: 'top', name: 'Top results', filter: { minValue: 8 } }];
  const rules = [
    { id: 'count-top', type: 'success-count', when: { operator: '>=', value: { expression: 'groupAvg("top")' } }, successesPerDie: 1 },
    { id: 'scaled', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: { expression: 'ruleResult("count-top") + groupMax("top") / 10' } },
  ];
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([die(9), die(8), die(2)], rules, groups);
  assert.equal(result.rules[0].successes, 1);
  assert.equal(result.rules[1].successes, 3.8);
});

test('numeric formulas reject future rules, unknown groups and groups depending on future rules', () => {
  const groups = [{ id: 'g', name: 'Group', filter: { minValue: 5 } }];
  assert.equal(isPostRollRules([
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: { expression: 'ruleResult("later")' } },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ], groups), false);
  assert.equal(isPostRollRules([
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: { expression: 'groupSum("missing")' } },
  ], groups), false);
  const futureDerived = [{
    id: 'future-group', name: 'Future group', filter: {},
    source: { ruleId: 'later', mode: 'selected' },
  }];
  assert.equal(isPostRollRules([
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: { expression: 'groupCount("future-group")' } },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ], futureDerived), false);
});


test('numeric inputs can use set operations as chained rule parameters', () => {
  const groups = [
    { id: 'a', name: 'A', filter: { minValue: 5 } },
    { id: 'b', name: 'B', filter: { minValue: 6 } },
  ];
  const rules = [
    { id: 'first', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
    { id: 'combined', type: 'total-threshold',
      target: { expression: 'groupIntersectionSum("a", "b") + groupDifferenceCount("a", "b")' },
      step: { expression: 'max(1, groupCount("a") - groupCount("b") + 1)' },
      successesPerStep: { expression: 'ruleResult("first") / 3' },
    },
  ];
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([die(9), die(6), die(4)], rules, groups);
  assert.equal(result.rules[1].successes, 5);
});

test('result modifiers adjust previous rule totals in order and later rules read the adjusted value', () => {
  const result = evaluatePostRollRules([die(8), die(6)], [
    { id: 'base-score', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'add-bonus', type: 'result-modifier', targetRuleId: 'base-score', operation: 'add', value: 2 },
    { id: 'multiply-score', type: 'result-modifier', targetRuleId: 'base-score', operation: 'multiply', value: 3 },
    { id: 'read-adjusted', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: { ruleResult: 'base-score' } },
  ]);
  assert.equal(result.rules[0].baseSuccesses, 2);
  assert.equal(result.rules[0].successes, 12);
  assert.equal(result.rules[0].modifications.length, 2);
  assert.equal(result.rules[1].successes, 2);
  assert.equal(result.rules[2].successes, 8);
  assert.equal(result.rules[3].successes, 24);
  assert.equal(result.netSuccesses, 36);
  assert.equal(result.successes, 36);
});

test('result modifier formulas can reference group statistics and previous rule outputs', () => {
  const groups = [{ id: 'high', name: 'High dice', filter: { minValue: 8 } }];
  const result = evaluatePostRollRules([die(8), die(9), die(2)], [
    { id: 'base-score', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'formula-mod', type: 'result-modifier', targetRuleId: 'base-score', operation: 'add', value: { expression: 'groupSum("high") - ruleResult("base-score")' } },
  ], groups);
  assert.equal(result.rules[0].successes, 17);
  assert.equal(result.rules[1].successes, 15);
  assert.equal(result.successes, 17);
});

test('result modifiers can convert previously classified dice and recalculate the score', () => {
  const result = evaluatePostRollRules([die(10), die(8), die(2), die(1), die(5)], [
    {
      id: 'classify', type: 'critical-outcomes',
      criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 },
      failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2,
    },
    { id: 'convert-success', type: 'result-modifier', targetRuleId: 'classify', operation: 'convert-outcomes', fromOutcome: 'success', toOutcome: 'failure', count: 1 },
    { id: 'convert-critical', type: 'result-modifier', targetRuleId: 'classify', operation: 'convert-outcomes', fromOutcome: 'critical-success', toOutcome: 'success', count: 1 },
  ]);
  const classification = result.rules[0];
  assert.equal(classification.baseSuccesses, 0);
  assert.equal(classification.successes, -3);
  assert.equal(classification.normalSuccessDice, 1);
  assert.equal(classification.failureDice, 2);
  assert.equal(classification.criticalSuccessDice, 0);
  assert.equal(classification.criticalFailureDice, 1);
  assert.equal(classification.dieTrace.find((trace) => trace.dieIndex === 0).outcome, 'success');
  assert.equal(classification.dieTrace.find((trace) => trace.dieIndex === 1).outcome, 'failure');
  assert.match(classification.dieTrace.find((trace) => trace.dieIndex === 0).reason, /convert-critical/);
  assert.equal(result.rules[1].successes, -2);
  assert.equal(result.rules[2].successes, -1);
  assert.equal(result.netSuccesses, -3);
  assert.equal(result.successes, 0);
});

test('result modifiers reject forward references, dice scopes and outcome conversion of non-classification rules', () => {
  const score = { id: 'score', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 };
  assert.equal(isPostRollRules([
    { id: 'modifier', type: 'result-modifier', targetRuleId: 'score', operation: 'add', value: 1 }, score,
  ]), false);
  assert.equal(isPostRollRules([
    score, { id: 'modifier', type: 'result-modifier', targetRuleId: 'score', operation: 'convert-outcomes', fromOutcome: 'success', toOutcome: 'failure', count: 1 },
  ]), false);
  assert.equal(isPostRollRules([
    score, { id: 'modifier', type: 'result-modifier', targetRuleId: 'score', operation: 'add', value: 1, consumeDice: true },
  ]), false);
  assert.equal(isPostRollRules([
    score, { id: 'modifier', type: 'result-modifier', targetRuleId: 'missing', operation: 'add', value: 1 },
  ]), false);
});

test('result modifiers safely skip division by zero and non-integer classification counts', () => {
  const result = evaluatePostRollRules([die(8)], [
    { id: 'score', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'divide-zero', type: 'result-modifier', targetRuleId: 'score', operation: 'divide', value: 0 },
    { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 },
      successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'fractional-count', type: 'result-modifier', targetRuleId: 'classify', operation: 'convert-outcomes',
      fromOutcome: 'success', toOutcome: 'failure', count: { expression: 'ruleResult("score") / 2' } },
  ]);
  assert.equal(result.rules[0].successes, 1);
  assert.match(result.rules[1].detail, /Division by zero/);
  assert.equal(result.rules[2].successes, 1);
  assert.match(result.rules[3].detail, /whole number/);
  assert.equal(result.successes, 2);
});

test('fixed result modifier values may be fractional while structural group sizes stay integral', () => {
  const fractional = [
    { id: 'base', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'bonus', type: 'result-modifier', targetRuleId: 'base', operation: 'add', value: 0.5 },
  ];
  assert.equal(isPostRollRules(fractional), true);
  assert.equal(evaluatePostRollRules([die(8)], fractional).rules[0].successes, 1.5);
  assert.equal(isPostRollRules([{ id: 'bad-set', type: 'matching-sets', matchSize: 2.5, face: null, successesPerSet: 1 }]), false);
  assert.equal(isPostRollRules([{ id: 'bad-sequence', type: 'sequence', length: { expression: '2.5' }, direction: 'ascending', successesPerSequence: 1 }]), false);
});

test('result modifiers can be gated by conditions that reference earlier results', () => {
  const rules = [
    { id: 'base', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'gate', type: 'success-count', when: { operator: '>=', value: 10 }, successesPerDie: 1 },
    { id: 'conditional-add', type: 'result-modifier', targetRuleId: 'base', operation: 'add', value: 3,
      when: { operator: '>=', value: { expression: 'ruleResult("gate") + 1' } } },
    { id: 'conditional-skip', type: 'result-modifier', targetRuleId: 'base', operation: 'add', value: 9,
      when: { operator: '>', value: 100 } },
  ];
  assert.equal(isPostRollRules(rules), true);
  const result = evaluatePostRollRules([die(10), die(8)], rules);
  assert.equal(result.rules[0].successes, 5);
  assert.equal(result.rules[1].successes, 1);
  assert.equal(result.rules[2].successes, 3);
  assert.match(result.rules[3].detail, /Condition not met/);
  assert.equal(result.rules[3].successes, 0);
  assert.equal(result.rules[0].modifications.length, 1);
  assert.equal(result.successes, 6);
  assert.equal(isPostRollRules([
    ...rules.slice(0, 2),
    { ...rules[2], when: { operator: '>=', value: { ruleResult: 'future' } } },
    { id: 'future', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ]), false);
});

test('minimum and maximum result modifiers clamp chained scores without changing dice', () => {
  const rules = [
    { id: 'base', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'minimum', type: 'result-modifier', targetRuleId: 'base', operation: 'minimum', value: 5 },
    { id: 'maximum', type: 'result-modifier', targetRuleId: 'base', operation: 'maximum', value: 3 },
  ];
  assert.equal(isPostRollRules(rules), true);
  const result = evaluatePostRollRules([die(8), die(9)], rules);
  assert.equal(result.rules[0].baseSuccesses, 2);
  assert.equal(result.rules[0].successes, 3);
  assert.deepEqual(result.rules[0].modifications.map((item) => [item.before, item.after]), [[2, 5], [5, 3]]);
  assert.deepEqual(result.rules.map((item) => item.successes), [3, 3, -2]);
  assert.equal(result.successes, 3);
});

test('outcome conversions can filter candidate dice and choose deterministically by value', () => {
  const result = evaluatePostRollRules([die(10), die(9), die(8)], [
    { id: 'classify', type: 'critical-outcomes',
      criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 },
      failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'convert', type: 'result-modifier', targetRuleId: 'classify', operation: 'convert-outcomes',
      fromOutcome: 'success', toOutcome: 'failure', count: 1,
      dieWhen: { operator: '>=', value: 8 }, selection: 'highest-value' },
  ]);
  const classification = result.rules[0];
  assert.equal(classification.successes, 2);
  assert.equal(classification.normalSuccessDice, 1);
  assert.equal(classification.failureDice, 1);
  assert.equal(classification.dieTrace.find((trace) => trace.dieIndex === 1).outcome, 'failure');
  assert.equal(classification.dieTrace.find((trace) => trace.dieIndex === 2).outcome, 'success');
  assert.equal(result.rules[1].successes, -2);
  assert.equal(result.successes, 2);
  assert.equal(isPostRollRules([
    { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 },
      successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'convert', type: 'result-modifier', targetRuleId: 'classify', operation: 'convert-outcomes',
      fromOutcome: 'success', toOutcome: 'failure', count: 1, dieWhen: { operator: '>=', value: { ruleResult: 'later' } } },
    { id: 'later', type: 'success-count', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ]), false);
});


test('cancel-result zeros a prior result and blocks later modifiers targeting it', () => {
  const result = evaluatePostRollRules([die(8), die(6), die(3)], [
    { id: 'base', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'cancel', type: 'result-modifier', targetRuleId: 'base', operation: 'cancel-result' },
    { id: 'blocked-bonus', type: 'result-modifier', targetRuleId: 'base', operation: 'add', value: 5 },
    { id: 'independent', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
  ]);
  assert.equal(isPostRollRules([
    { id: 'base', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { id: 'cancel', type: 'result-modifier', targetRuleId: 'base', operation: 'cancel-result' },
  ]), true);
  assert.equal(result.rules[0].successes, 0);
  assert.equal(result.rules[0].cancelled, true);
  assert.equal(result.rules[0].modifications[0].operation, 'cancel-result');
  assert.equal(result.rules[1].successes, -1);
  assert.match(result.rules[2].detail, /already cancelled/);
  assert.equal(result.rules[3].successes, 2);
  assert.equal(result.successes, 2);
});

test('protected classifications cannot be replaced even by a higher-priority rule', () => {
  const result = evaluatePostRollRules([die(10), die(9), die(8), die(2)], [
    { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 },
      successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'protect-nine', type: 'result-modifier', targetRuleId: 'classify', operation: 'protect-outcomes',
      outcomes: ['success'], dieWhen: { operator: '=', value: 9 } },
    { id: 'replace-all', type: 'result-modifier', targetRuleId: 'classify', operation: 'replace-outcomes',
      fromOutcome: 'success', toOutcome: 'failure', priority: 100 },
  ]);
  const classification = result.rules[0];
  assert.equal(classification.dieTrace.find((trace) => trace.dieIndex === 1).classificationProtected, true);
  assert.equal(classification.dieTrace.find((trace) => trace.dieIndex === 1).outcome, 'success');
  assert.equal(classification.dieTrace.find((trace) => trace.dieIndex === 2).outcome, 'failure');
  assert.equal(classification.dieTrace.find((trace) => trace.dieIndex === 2).classificationPriority, 100);
  assert.equal(classification.normalSuccessDice, 1);
  assert.equal(classification.failureDice, 2);
  assert.equal(result.rules[1].successes, 0);
  assert.equal(result.rules[2].successes, -2);
});

test('classification priorities block lower-priority conflicts but allow explicit equal-priority chains', () => {
  const result = evaluatePostRollRules([die(8)], [
    { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 },
      successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'first-change', type: 'result-modifier', targetRuleId: 'classify', operation: 'convert-outcomes',
      fromOutcome: 'success', toOutcome: 'failure', count: 1, priority: 2 },
    { id: 'lower-priority', type: 'result-modifier', targetRuleId: 'classify', operation: 'replace-outcomes',
      fromOutcome: 'failure', toOutcome: 'critical-success', priority: 1 },
    { id: 'equal-priority-chain', type: 'result-modifier', targetRuleId: 'classify', operation: 'replace-outcomes',
      fromOutcome: 'failure', toOutcome: 'critical-success', priority: 2 },
    { id: 'higher-priority-override', type: 'result-modifier', targetRuleId: 'classify', operation: 'replace-outcomes',
      fromOutcome: 'success', toOutcome: 'critical-failure', priority: 3 },
    { id: 'same-priority-conflict', type: 'result-modifier', targetRuleId: 'classify', operation: 'replace-outcomes',
      fromOutcome: 'success', toOutcome: 'critical-success', priority: 3 },
  ]);
  const trace = result.rules[0].dieTrace[0];
  assert.equal(trace.outcome, 'critical-failure');
  assert.equal(trace.baseOutcome, 'success');
  assert.equal(trace.classificationPriority, 3);
  assert.match(result.rules[2].detail, /higher or equal classification priority/);
  assert.equal(result.rules[3].successes, 3);
  assert.equal(result.rules[4].successes, -4);
  assert.match(result.rules[5].detail, /higher or equal classification priority/);
  assert.equal(result.rules[0].successes, -2);
  assert.equal(result.successes, 0);
});

test('modifier validation requires bounded conversion counts, priorities and protected categories', () => {
  const base = { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 },
    successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
    criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 };
  assert.equal(isPostRollRules([base, { id: 'replace', type: 'result-modifier', targetRuleId: 'classify',
    operation: 'replace-outcomes', fromOutcome: 'success', toOutcome: 'failure' }]), true);
  assert.equal(isPostRollRules([base, { id: 'convert', type: 'result-modifier', targetRuleId: 'classify',
    operation: 'convert-outcomes', fromOutcome: 'success', toOutcome: 'failure' }]), false);
  assert.equal(isPostRollRules([base, { id: 'bad-priority', type: 'result-modifier', targetRuleId: 'classify',
    operation: 'replace-outcomes', fromOutcome: 'success', toOutcome: 'failure', priority: 101 }]), false);
  assert.equal(isPostRollRules([base, { id: 'bad-protection', type: 'result-modifier', targetRuleId: 'classify',
    operation: 'protect-outcomes', outcomes: [] }]), false);
  assert.equal(isPostRollRules([base, { id: 'cancel', type: 'result-modifier', targetRuleId: 'classify', operation: 'cancel-result' }]), true);
});

test('named-group outcome aggregates read classifications after ordered conversions and feed later modifiers', () => {
  const groups = [{ id: 'high', name: 'High dice', filter: { minValue: 8 } }];
  const result = evaluatePostRollRules([die(10), die(9), die(8), die(2)], [
    {
      id: 'classify', type: 'critical-outcomes',
      criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 },
      failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2,
    },
    { id: 'convert', type: 'result-modifier', targetRuleId: 'classify', operation: 'convert-outcomes', fromOutcome: 'success', toOutcome: 'failure', count: 1, selection: 'highest-value' },
    { id: 'group-bonus', type: 'result-modifier', targetRuleId: 'classify', operation: 'add', value: { expression: 'groupOutcomeCount("high", "classify", "success") + groupOutcomeScore("high", "classify")' } },
  ], groups);
  assert.equal(isPostRollRules([
    { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 }, criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'group-bonus', type: 'result-modifier', targetRuleId: 'classify', operation: 'add', value: { expression: 'groupOutcomeCount("high", "classify", "success") + groupOutcomeScore("high", "classify")' } },
  ], groups), true);
  assert.equal(result.rules[0].successes, 4);
  assert.equal(result.rules[2].successes, 3);
  assert.equal(result.rules[0].dieTrace.find((trace) => trace.dieIndex === 1).outcome, 'failure');
  assert.equal(result.successes, 4);
});

test('named groups derived from outcomes see post-modifier classifications', () => {
  const groups = [{ id: 'final-failures', name: 'Final failures', filter: {}, source: { ruleId: 'classify', mode: 'die-outcome', outcomes: ['failure'] } }];
  const rules = [
    { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 }, criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 },
    { id: 'convert', type: 'result-modifier', targetRuleId: 'classify', operation: 'convert-outcomes', fromOutcome: 'success', toOutcome: 'failure', count: 1, selection: 'highest-value' },
    { id: 'count-final-failures', type: 'success-count', groupId: 'final-failures', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ];
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([die(10), die(9), die(8), die(2)], rules, groups);
  assert.deepEqual(result.rules[2].scopeDiceIndices, [1, 3]);
  assert.equal(result.rules[2].successes, 2);
});

test('group outcome formula helpers reject missing groups and non-classification rule targets', () => {
  const classify = { id: 'classify', type: 'critical-outcomes', criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 8 }, failureWhen: { operator: '<=', value: 2 }, criticalFailureWhen: { operator: '<=', value: 1 }, criticalSuccessesPerDie: 2, successesPerDie: 1, failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2 };
  const modifier = { id: 'bonus', type: 'result-modifier', targetRuleId: 'classify', operation: 'add', value: { expression: 'groupOutcomeCount("high", "classify", "success")' } };
  const groups = [{ id: 'high', name: 'High', filter: { minValue: 8 } }];
  assert.equal(isPostRollRules([classify, modifier], groups), true);
  assert.equal(isPostRollRules([classify, { ...modifier, value: { expression: 'groupOutcomeCount("missing", "classify", "success")' } }], groups), false);
  assert.equal(isPostRollRules([
    { id: 'classify', type: 'success-count', when: { operator: '>=', value: 8 }, successesPerDie: 1 },
    { ...modifier, targetRuleId: 'classify', value: { expression: 'groupOutcomeScore("high", "classify")' } },
  ], groups), false);
});


test('Post-Roll numeric rules and group membership expressions can read snapshotted Number and Rating field values', () => {
  const groups = [{ id: 'above-difficulty', name: 'Above difficulty', filter: {}, expression: 'die.value >= fieldValue("difficulty")' }];
  const rules = [{ id: 'successes', type: 'success-count', groupId: 'above-difficulty', when: { operator: '>=', value: { expression: 'fieldValue("difficulty")' } }, successesPerDie: 1 }];
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([die(7), die(8), die(9)], rules, groups, { difficulty: 8.5 });
  assert.equal(result.successes, 1);
  assert.equal(result.rules[0].selectedDiceIndices.length, 1);
});


test('Post-Roll fieldValue references are discoverable for trusted roll snapshots', () => {
  const rules = [{ id: 'target', type: 'success-count', when: { operator: '>=', value: { expression: 'fieldValue("difficulty") + fieldValue("bonus")' } }, successesPerDie: 1 }];
  const groups = [{ id: 'g', name: 'G', filter: {}, expression: 'die.value >= fieldValue("difficulty")' }];
  assert.deepEqual(postRollRulesFieldIds(rules, groups).sort(), ['bonus', 'difficulty']);
});

test('Post-Roll group membership expressions accept multiline whitespace, field snapshots and rule/group references', () => {
  const expression = [
    'die.label == "hunger" &&',
    '\tdie.value == 10 &&',
    'groupCount("all-tens") >= 2 &&',
    'ruleResult("base-successes") +',
    'ruleResult("pairs-of-tens") >= fieldValue("difficult")',
  ].join('\r\n');
  const groups = [
    { id: 'all-tens', name: 'All Tens', filter: {}, resultCondition: { operator: '=', value: 10 } },
    { id: 'paired-hunger-tens', name: 'Paired Hunger Tens', filter: {}, expression },
  ];
  const rules = [
    { id: 'base-successes', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'pairs-of-tens', type: 'matching-sets', groupId: 'all-tens', matchSize: 2, face: 10, successesPerSet: 2 },
    { id: 'mark-hunger-ten', type: 'success-count', groupId: 'paired-hunger-tens', when: { operator: '>=', value: 1 }, successesPerDie: 1 },
  ];
  assert.equal(isPostRollDieGroups(groups), true);
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([
    die(10, { label: 'normal' }), die(10, { label: 'hunger' }), die(6, { label: 'normal' }),
  ], rules, groups, { difficult: 3 });
  assert.deepEqual(result.rules[2].selectedDiceIndices, [1]);
  assert.equal(result.rules[2].successes, 1);
  assert.equal(isPostRollDieGroups([{ id: 'unsafe', name: 'Unsafe', filter: {}, expression: 'die.value > 1\u000b' }]), false);
});

test('Post-Roll numeric expressions accept line breaks and tabs but reject other control characters', () => {
  const rules = [{ id: 'line-target', type: 'success-count', when: { operator: '>=', value: { expression: 'fieldValue("difficulty") +\n\t1' } }, successesPerDie: 1 }];
  assert.equal(isPostRollRules(rules), true);
  assert.equal(isPostRollRules([{ ...rules[0], when: { operator: '>=', value: { expression: 'fieldValue("difficulty") +\u000b1' } } }]), false);
});
test('matching-set group membership marks both dice only in contaminated pairs', () => {
  const groups = [
    { id: 'all-tens', name: 'All Tens', filter: {}, resultCondition: { operator: '=', value: 10 } },
    { id: 'messy-pairs', name: 'Messy pairs', filter: {}, expression: 'die.value == 10 && ruleSelected("pairs") && ruleGroupCount("pairs", "hunger") > 0 && ruleResult("base") + ruleResult("pairs") >= fieldValue("difficult")' },
    { id: 'clean-pairs', name: 'Clean pairs', filter: {}, expression: 'die.value == 10 && ruleSelected("pairs") && ruleGroupCount("pairs", "hunger") == 0 && ruleResult("base") + ruleResult("pairs") >= fieldValue("difficult")' },
  ];
  const marker = (id, groupId) => ({ id, type: 'critical-outcomes', groupId,
    criticalSuccessWhen: { operator: '>=', value: 10 }, successWhen: { operator: '>=', value: 6 },
    failureWhen: { operator: '<=', value: 5 }, criticalFailureWhen: { operator: '<=', value: 1 },
    criticalSuccessesPerDie: 0, successesPerDie: 0, failurePenaltyPerDie: 0, criticalFailurePenaltyPerDie: 0 });
  const rules = [
    { id: 'base', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'pairs', type: 'matching-sets', groupId: 'all-tens', matchSize: 2, face: 10, successesPerSet: 2 },
    marker('messy-marker', 'messy-pairs'), marker('clean-marker', 'clean-pairs'),
  ];
  assert.equal(isPostRollDieGroups(groups), true);
  assert.equal(isPostRollRules(rules, groups), true);
  const result = evaluatePostRollRules([
    die(10, { label: 'normal' }), die(10, { label: 'hunger' }),
    die(10, { label: 'normal' }), die(10, { label: 'normal' }), die(6, { label: 'normal' }),
  ], rules, groups, { difficult: 3 });
  assert.deepEqual(result.rules[2].selectedDiceIndices, [0, 1]);
  assert.deepEqual(result.rules[3].selectedDiceIndices, [2, 3]);
});

test('ruleGroupCount rejects references to non-matching-set rules', () => {
  const groups = [{ id: 'invalid', name: 'Invalid', filter: {}, expression: 'die.value == 10 && ruleGroupCount("base", "hunger") > 0' }];
  const rules = [{ id: 'base', type: 'success-count', when: { operator: '>=', value: 6 }, successesPerDie: 1 },
    { id: 'marker', type: 'success-count', groupId: 'invalid', when: { operator: '>=', value: 1 }, successesPerDie: 1 }];
  assert.equal(isPostRollDieGroups(groups), true);
  assert.equal(isPostRollRules(rules, groups), false);
});

