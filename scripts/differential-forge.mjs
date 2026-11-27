import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultForgeDiceSet, validateDiceSetProfile } from '../src/core/formula/diceSets.ts';
import { rollForgeFormulaWithDiceSet } from '../src/core/formula/roller.ts';

const forgeRoot = process.env.FORGE_SOURCE_DIR?.trim();
if (!forgeRoot) {
  console.error('Set FORGE_SOURCE_DIR to the root of the Statblock Forge 0.5.12+ source checkout.');
  process.exit(2);
}

const forgeModule = await import(pathToFileURL(resolve(forgeRoot, 'src/statblocks/atlasOffMapDiceRoller.ts')).href);
if (typeof forgeModule.rollForgeOffMapDiceFormula !== 'function') {
  throw new Error('The supplied Forge source does not expose rollForgeOffMapDiceFormula.');
}
const { rollForgeOffMapDiceFormula } = forgeModule;

function makeSet(overrides = {}) {
  return validateDiceSetProfile({ ...defaultForgeDiceSet(), ...overrides });
}

const sets = [
  makeSet(),
  makeSet({
    id: 'builtin:d20-roll-under', name: 'd20 roll-under', source: 'template', crit: 'roll-under',
  }),
  makeSet({
    id: 'builtin:d100-roll-under', name: 'd100 roll-under', source: 'template',
    dice: [{ count: 1, sides: 100 }], crit: 'roll-under',
  }),
  makeSet({
    id: 'builtin:d10-exploding', name: 'd10 exploding', source: 'template',
    dice: [{ count: 1, sides: 10 }], crit: 'natural',
    explode: { dice: 'default', repeats: false, highFaces: 1, lowFaces: 1 },
  }),
  makeSet({
    id: 'builtin:power-roll', name: 'Power Roll', source: 'template',
    dice: [{ count: 2, sides: 10 }], crit: 'high-total',
    advantage: { kind: 'number', value: 2 }, disadvantage: { kind: 'number', value: 2 },
  }),
  makeSet({
    id: 'custom:storm', name: 'Storm', builtIn: false, source: 'template',
    dice: [{ count: 1, sides: 20 }], crit: 'natural',
    advantage: { kind: 'die', sides: 6, name: 'Surge', colour: '#ffaa00' },
    disadvantage: { kind: 'die', sides: 6, name: 'Drag', colour: '#00aaff' },
  }),
  makeSet({
    id: 'custom:d10-chain', name: 'D10 chain', builtIn: false, source: 'template',
    dice: [{ count: 1, sides: 10 }], crit: 'natural',
    explode: { dice: 'default', repeats: true, highFaces: 1, lowFaces: 1 },
    advantage: { kind: 'keep' }, disadvantage: { kind: 'keep' },
  }),
  makeSet({
    id: 'custom:all-exp', name: 'All explode', builtIn: false, source: 'template',
    dice: [{ count: 2, sides: 6 }], crit: 'none',
    explode: { dice: 'all', repeats: false, highFaces: 1, lowFaces: 1 },
  }),
  makeSet({
    id: 'custom:d100-tens', name: 'D100 tens', builtIn: false, source: 'template',
    dice: [{ count: 1, sides: 100 }], crit: 'roll-under',
    advantage: { kind: 'keep', tensOnly: true }, disadvantage: { kind: 'keep', tensOnly: true },
  }),
];

const cases = [
  [0, '1d20+5'], [0, '1d20+5 adv'], [0, '1d20+5 dis'],
  [0, '4d6kh3'], [0, '4d6kl2'], [0, '4d6dh1'], [0, '4d6dl1'],
  [0, '4d6r<3kh3'], [0, '2d6!kh1'], [0, '((1d8+2)*2)-1d4'],
  [0, '2d6+3d4'], [0, '4d10cs>=8'], [0, '4d10cf<=2'], [0, '-1d6+1d6'],
  [1, '1d20 adv'], [1, '1d20 dis'], [1, '1d20+3 adv'], [1, '1d20+3 dis'],
  [2, '1d100 adv'], [2, '1d100 dis'],
  [3, '1d10'], [3, '2d10'], [3, '1d10!'], [3, '1d10!i'],
  [4, '2d10'], [4, '2d10+3'], [4, '2d10 adv'], [4, '2d10 dis'],
  [5, '1d20 adv'], [5, '1d20 dis'],
  [6, '1d10 adv'], [6, '1d10 dis'], [6, '1d10!kh1'],
  [7, '2d6+1d4'], [7, '-1d6+1d6'],
  [8, '1d100 adv'], [8, '1d100 dis'],
];

function sequence(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state + 0.5) / 4_294_967_296;
  };
}

function normalizeDice(dice) {
  return dice.map((die) => ({
    die: die.die,
    value: die.value,
    max: die.max,
    min: die.min,
    negative: die.negative === true,
    exploded: die.exploded === true,
    rerolled: die.rerolled === true,
    dropped: die.dropped === true,
    success: die.success === true,
    failure: die.failure === true,
    label: die.label,
    name: die.name,
    colour: die.colour,
    advantage: die.advantage === true,
    sharedUnits: die.sharedUnits === true,
  }));
}

function normalize(result) {
  return {
    total: result.total,
    crit: result.crit ?? null,
    advantage: result.advantage ?? null,
    rolls: normalizeDice(result.rolls),
  };
}

let comparisons = 0;
let acceptRejectMismatches = 0;
const mismatches = [];
const seedsPerCase = 40;

for (const [setIndex, formula] of cases) {
  const set = sets[setIndex];
  for (let seed = 1; seed <= seedsPerCase; seed += 1) {
    const seedValue = seed * 7919 + setIndex * 101;
    const drtRandom = sequence(seedValue);
    const forgeRandom = sequence(seedValue);
    let drt;
    let forge;
    let drtError;
    let forgeError;

    try {
      drt = rollForgeFormulaWithDiceSet(formula, set, (maximum) => Math.floor(drtRandom() * maximum));
    } catch (error) {
      drtError = error instanceof Error ? error.message : String(error);
    }

    try {
      const result = rollForgeOffMapDiceFormula(
        formula,
        {
          id: set.id, name: set.name, builtIn: set.builtIn,
          dice: set.dice.map((group) => ({ ...group })), crit: set.crit,
          ...(set.explode ? { explode: { ...set.explode } } : {}),
          ...(set.advantage ? { advantage: { ...set.advantage } } : {}),
          ...(set.disadvantage ? { disadvantage: { ...set.disadvantage } } : {}),
        },
        { type: 'statblock', statblockPath: 'differential-test.md', abilityName: 'Differential test' },
        null,
        forgeRandom,
        1,
        () => 'differential-id',
      );
      if (result.ok) forge = result.result;
      else forgeError = result.error;
    } catch (error) {
      forgeError = error instanceof Error ? error.message : String(error);
    }

    comparisons += 1;
    if (Boolean(drtError) !== Boolean(forgeError)) acceptRejectMismatches += 1;
    const drtNormalized = drt ? normalize(drt) : null;
    const forgeNormalized = forge ? normalize(forge) : null;
    if (JSON.stringify(drtNormalized) !== JSON.stringify(forgeNormalized)
      || Boolean(drtError) !== Boolean(forgeError)) {
      mismatches.push({ set: set.name, formula, seed, drt: drtNormalized, forge: forgeNormalized, drtError, forgeError });
    }
  }
}

const summary = {
  forgeSource: resolve(forgeRoot),
  comparedCases: cases.length,
  seedsPerCase,
  deterministicComparisons: comparisons,
  acceptRejectMismatches,
  semanticMismatches: mismatches.length,
  mismatches: mismatches.slice(0, 20),
};
console.log(JSON.stringify(summary, null, 2));
if (mismatches.length > 0) process.exitCode = 1;
