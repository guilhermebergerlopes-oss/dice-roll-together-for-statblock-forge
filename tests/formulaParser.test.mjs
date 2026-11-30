import test from 'node:test';
import assert from 'node:assert/strict';
import { completeForgeFormulaWithDiceSet } from '../src/core/formula/roller.ts';
import { parseForgeDiceFormula } from '../src/core/formula/parser.ts';
import { rollForgeFormula } from '../src/core/formula/roller.ts';

const sequence = (values) => {
  let index = 0;
  return (max) => {
    const value = values[index++] ?? 0;
    return Math.min(max - 1, Math.max(0, value));
  };
};

test('parses standard Forge dice and arithmetic', () => {
  for (const source of ['1d20', '2d6+3', '2d6-1d4', '(1d8+2)*2', 'd%', '3dF', '4d6kh3']) {
    const parsed = parseForgeDiceFormula(source);
    assert.equal(parsed.ok, true, `${source}: ${parsed.ok ? '' : parsed.message}`);
  }
});

test('parses keep/drop, reroll, explosion, tally and labels', () => {
  for (const source of ['4d6kh3', '4d6kl2', '4d6dh1', '4d6dl1', '4d6k3', '4d6d1', '4d6r1', '4d6ro1', '4d6rr1', '2d6!', '2d6!3', '2d6!i', '2d6x', '2d6xo', '2d10x>=9', '8d10cs>=8', '8d10cf<=1', '8d6>=5', '8d6<=2', '2d6[fire]', '2[Proficiency]']) {
    const parsed = parseForgeDiceFormula(source);
    assert.equal(parsed.ok, true, `${source}: ${parsed.ok ? '' : parsed.message}`);
  }
});

test('normalizes calculated dice counts and arithmetic modifier expressions', () => {
  assert.equal(parseForgeDiceFormula('(3+2)d6kh(1+1)').ok, true);
  assert.equal(parseForgeDiceFormula('8d6kh(3+2)').ok, true);
  assert.equal(parseForgeDiceFormula('4d6r>=(1+2)x>=(2*2)').ok, true);
  assert.equal(parseForgeDiceFormula('4d6cs>=(2+2)').ok, true);
});

test('retains written advantage and disadvantage metadata', () => {
  assert.equal(parseForgeDiceFormula('1d20+5 adv').requestedAdvantage, 'advantage');
  assert.equal(parseForgeDiceFormula('1d20+5 dis').requestedAdvantage, 'disadvantage');
  assert.equal(parseForgeDiceFormula('1d20+5').requestedAdvantage, null);
});

test('enforces Forge formula bounds and invalid modifier combinations', () => {
  assert.equal(parseForgeDiceFormula('1d6kh0').ok, false);
  assert.equal(parseForgeDiceFormula('1d6kh2').ok, false);
  assert.equal(parseForgeDiceFormula('1d1').ok, false);
  assert.equal(parseForgeDiceFormula('1d6x>=1').ok, false);
  assert.equal(parseForgeDiceFormula('3dF!').ok, false);
  assert.equal(parseForgeDiceFormula('d6++2').ok, false);
  assert.equal(parseForgeDiceFormula('1d6/0').ok, false);
  assert.equal(parseForgeDiceFormula('1d6+'.padEnd(5001, '1')).code, 'length');
});

test('rolls a deterministic d20 and adds a numeric modifier', () => {
  const result = rollForgeFormula('1d20+5', sequence([9]));
  assert.equal(result.rolls[0].value, 10);
  assert.equal(result.total, 15);
  assert.equal(result.modifiers, 5);
});

test('keep-highest drops the lower dice and totals only retained dice', () => {
  const result = rollForgeFormula('4d6kh3', sequence([0, 1, 2, 3]));
  assert.deepEqual(result.rolls.map((die) => die.value), [1, 2, 3, 4]);
  assert.deepEqual(result.rolls.map((die) => Boolean(die.dropped)), [true, false, false, false]);
  assert.equal(result.total, 9);
});

test('rerolls are recorded but do not contribute to the total', () => {
  const result = rollForgeFormula('1d6r1', sequence([0, 4]));
  assert.deepEqual(result.rolls.map((die) => [die.value, Boolean(die.rerolled)]), [[1, true], [5, false]]);
  assert.equal(result.total, 5);
});

test('exploding dice retain every result in the roll detail', () => {
  const result = rollForgeFormula('1d6!', sequence([5, 1]));
  assert.deepEqual(result.rolls.map((die) => [die.value, Boolean(die.exploded)]), [[6, false], [2, true]]);
  assert.equal(result.total, 8);
});

test('success counting counts each standing die meeting the threshold', () => {
  const result = rollForgeFormula('4d10cs>=8', sequence([5, 6, 7, 8]));
  assert.equal(result.total, 2);
  assert.deepEqual(result.rolls.map((die) => Boolean(die.success)), [false, false, true, true]);
});

test('Fate dice produce values from minus one to plus one', () => {
  const result = rollForgeFormula('3dF', sequence([0, 1, 2]));
  assert.deepEqual(result.rolls.map((die) => die.value), [-1, 0, 1]);
  assert.equal(result.total, 0);
});

test('normalizes Forge Dice Field Unicode operators and count-to-die whitespace', () => {
  assert.equal(parseForgeDiceFormula('2d6 − 1').ok, true);
  assert.equal(parseForgeDiceFormula('(1d6 + 2) × 3').ok, true);
  assert.equal(parseForgeDiceFormula('3 d6 + 1').ok, true);
  assert.equal(parseForgeDiceFormula('3 d 6 + 1').ok, true);
  assert.equal(parseForgeDiceFormula('2d6 + -1').source, '2d6 -1');
});

test('raw Forge formula grammar accepts arithmetic dice counts without Dice Field text normalization', async () => {
  const { parseForgeRawFormula, parseResolvedForgeDiceFieldFormula } = await import('../src/core/formula/parser.ts');
  assert.equal(parseForgeRawFormula('(2+3)d6kh2').ok, true);
  assert.equal(parseForgeRawFormula('2d6 − 1').ok, false, 'Rest/raw grammar does not inherit Dice Field Unicode normalization');
  assert.equal(parseResolvedForgeDiceFieldFormula('1d20+5').ok, true);
  assert.equal(parseResolvedForgeDiceFieldFormula('2[Proficiency]').ok, false, 'a Dice Field requires at least one die');
});


test('Set Dice completes a bonus-only Forge link with the selected Template dice', () => {
  const d20 = {
    id: 'builtin:d20', name: 'd20', builtIn: true, source: 'default-d20',
    dice: [{ count: 1, sides: 20 }], crit: 'natural',
    advantage: { kind: 'keep' }, disadvantage: { kind: 'keep' },
  };
  assert.equal(completeForgeFormulaWithDiceSet('+5', d20), '1d20+5');
  const power = {
    id: 'builtin:power-roll', name: 'Power roll', builtIn: true, source: 'template',
    dice: [{ count: 2, sides: 10 }], crit: 'high-total',
    advantage: { kind: 'number', value: 2 }, disadvantage: { kind: 'number', value: 2 },
  };
  assert.equal(completeForgeFormulaWithDiceSet('+3', power), '2d10+3');
  assert.equal(completeForgeFormulaWithDiceSet('+5 adv', d20), '1d20+5 adv');
});

test('rejects executable code and script-like payloads as invalid formula syntax', () => {
  const maliciousInputs = [
    'globalThis.process.exit()',
    'process.env.SECRET',
    'require("fs")',
    'new Function("return 1")()',
    '1d20; fetch("https://example.invalid")',
    '<script>alert(1)</script>',
    '1d20 + (await import("node:fs"))',
    '1d20 + constructor.constructor("return 1")()',
  ];
  for (const source of maliciousInputs) {
    const parsed = parseForgeDiceFormula(source);
    assert.equal(parsed.ok, false, `Expected formula to reject executable input: ${source}`);
  }
});

test('rejects formulas beyond the parser character limit before evaluation', () => {
  const parsed = parseForgeDiceFormula(`1d20+${'1'.repeat(5000)}`);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.code, 'length');
});

test('DRT parser accepts the shared 5,000-character Dice Formula limit', () => {
  const valid = parseForgeDiceFormula('1d6' + ' '.repeat(4995) + '+1');
  assert.equal(valid.ok, true);
  const tooLong = parseForgeDiceFormula('1d6' + ' '.repeat(4996) + '+1');
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.code, 'length');
});
