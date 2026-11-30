import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateDiceFormulaCondition,
  resolveConditionalDiceFormula,
  validateConditionalDiceFormula,
} from '../src/core/formula/conditionalDiceFormula.ts';
import { resolveApprovedDiceFieldFormula } from '../src/server/verification/verifiedCharacterProfiles.ts';
import { parseForgeDiceFormula } from '../src/core/formula/parser.ts';

const formula = '(({pool}-{hunger})>=0 ? (({pool}-{hunger})d10cs>5+({hunger})d10cs>5[hunger]) : ({pool})d10cs>5[hunger])';

test('DRT safely evaluates a pre-roll conditional condition', () => {
  assert.equal(evaluateDiceFormulaCondition('(8 - 3) >= 0'), true);
  assert.equal(evaluateDiceFormulaCondition('(2 - 4) >= 0'), false);
  assert.equal(evaluateDiceFormulaCondition('true && 4 > 2'), true);
  assert.equal(evaluateDiceFormulaCondition('1 / 0 > 0'), null);
  assert.equal(evaluateDiceFormulaCondition('floor(4.9) == 4 && ceil(4.1) == 5'), true);
  assert.equal(evaluateDiceFormulaCondition('round(4.6) == 5 && abs(-3) == 3'), true);
  assert.equal(evaluateDiceFormulaCondition('min(2, 5, 1) == 1 && max(2, 5, 1) == 5'), true);
});

test('DRT resolves nested ternary branches before calling the regular dice parser', () => {
  assert.equal(resolveConditionalDiceFormula('0 ? 1d6 : 1 ? 2d8 : 3d10'), '2d8');
  const selected = resolveConditionalDiceFormula('8 - 3 >= 0 ? 5d10cs>5+3d10cs>5[hunger] : 8d10[hunger]');
  assert.equal(selected, '5d10cs>5+3d10cs>5[hunger]');
  assert.equal(parseForgeDiceFormula(selected).ok, true);
});

test('DRT conditional validation checks both branches before trusting a GM template', () => {
  assert.equal(validateConditionalDiceFormula('1 >= 0 ? 2d10 : 3d10[hunger]', (branch) => parseForgeDiceFormula(branch).ok), true);
  assert.equal(validateConditionalDiceFormula('1 >= 0 ? 2d10 : invalid', (branch) => parseForgeDiceFormula(branch).ok), false);
});

test('GM-approved Dice Formula selects the branch using host-confirmed field values', () => {
  const field = { fieldKey: 'pool', label: 'Pool', hostFormula: formula, references: ['pool', 'hunger'] };
  const normal = resolveApprovedDiceFieldFormula(field, { pool: 8, hunger: 3 }, ['pool', 'hunger']);
  const normalParsed = parseForgeDiceFormula(normal);
  assert.equal(normalParsed.ok, true);
  assert.deepEqual(normalParsed.terms.map((term) => term.count), [5, 3]);
  assert.deepEqual(normalParsed.terms.map((term) => term.label ?? null), [null, 'hunger']);
  const hungerOnly = resolveApprovedDiceFieldFormula(field, { pool: 2, hunger: 4 }, ['pool', 'hunger']);
  const hungerParsed = parseForgeDiceFormula(hungerOnly);
  assert.equal(hungerParsed.ok, true);
  assert.deepEqual(hungerParsed.terms.map((term) => term.count), [2]);
  assert.deepEqual(hungerParsed.terms.map((term) => term.label ?? null), ['hunger']);
});

test('DRT evaluates the actual multi-reference Counter formula with GM values', () => {
  const refs = [
    'physical_selection.strength', 'physical.0.remaining',
    'physical_selection.dexterity', 'physical.1.remaining',
    'physical_selection.stamina', 'physical.2.remaining',
    'social_selection.charisma', 'social.0.remaining',
    'social_selection.manipulation', 'social.1.remaining',
    'social_selection.composure', 'social.2.remaining',
    'mental_selection.intelligence', 'mental.0.remaining',
    'mental_selection.wits', 'mental.1.remaining',
    'mental_selection.resolve', 'mental.2.remaining',
    '{athletics.0.remaining}', 'hunger',
  ];
  const sum = [
    '{physical_selection.strength}*{physical.0.remaining}',
    '{physical_selection.dexterity}*{physical.1.remaining}',
    '{physical_selection.stamina}*{physical.2.remaining}',
    '{social_selection.charisma}*{social.0.remaining}',
    '{social_selection.manipulation}*{social.1.remaining}',
    '{social_selection.composure}*{social.2.remaining}',
    '{mental_selection.intelligence}*{mental.0.remaining}',
    '{mental_selection.wits}*{mental.1.remaining}',
    '{mental_selection.resolve}*{mental.2.remaining}',
    '{athletics.0.remaining}',
  ].join('+');
  const hostFormula = `((${sum})-{hunger})>=0 ? (((${sum})-{hunger})d10cs>5+({hunger})d10cs>5[hunger]) : ((${sum})d10cs>5[hunger])`;
  const values = {
    'physical_selection.strength': 1, 'physical.0.remaining': 3,
    'physical_selection.dexterity': 1, 'physical.1.remaining': 1,
    'physical_selection.stamina': 0, 'physical.2.remaining': 0,
    'social_selection.charisma': 0, 'social.0.remaining': 1,
    'social_selection.manipulation': 0, 'social.1.remaining': 1,
    'social_selection.composure': 0, 'social.2.remaining': 1,
    'mental_selection.intelligence': 0, 'mental.0.remaining': 1,
    'mental_selection.wits': 0, 'mental.1.remaining': 1,
    'mental_selection.resolve': 0, 'mental.2.remaining': 1,
    'athletics.0.remaining': 0, hunger: 2,
  };
  const field = { fieldKey: 'pool', label: 'Pool', hostFormula, references: refs };
  const resolved = resolveApprovedDiceFieldFormula(field, values, refs);
  const parsed = parseForgeDiceFormula(resolved);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.terms.map((term) => term.count), [2, 2]);
  assert.deepEqual(parsed.terms.map((term) => term.label ?? null), [null, 'hunger']);
  const hungerOnly = resolveApprovedDiceFieldFormula(field, { ...values, 'physical_selection.strength': 0, 'physical_selection.dexterity': 0, hunger: 2 }, refs);
  const fallbackParsed = parseForgeDiceFormula(hungerOnly);
  assert.equal(fallbackParsed.ok, true);
  assert.deepEqual(fallbackParsed.terms.map((term) => term.count), [0]);
  assert.deepEqual(fallbackParsed.terms.map((term) => term.label ?? null), ['hunger']);
});
