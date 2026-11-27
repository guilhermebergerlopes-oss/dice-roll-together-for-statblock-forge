import type { ForgeTemplateDiceSetContract, ForgeTemplateAdvantageRuleContract } from '../../integration/statblock-forge/templateContracts.ts';

export const BUILTIN_DICE_SETS: readonly ForgeTemplateDiceSetContract[] = Object.freeze([
  { id: 'builtin:d20', name: 'd20', builtIn: true, source: 'default-d20', dice: [{ count: 1, sides: 20 }], crit: 'natural', advantage: { kind: 'keep' }, disadvantage: { kind: 'keep' } },
  { id: 'builtin:d20-roll-under', name: 'd20 roll-under', builtIn: true, source: 'template', dice: [{ count: 1, sides: 20 }], crit: 'roll-under', advantage: { kind: 'keep' }, disadvantage: { kind: 'keep' } },
  { id: 'builtin:d100-roll-under', name: 'd100 roll-under', builtIn: true, source: 'template', dice: [{ count: 1, sides: 100 }], crit: 'roll-under', advantage: { kind: 'keep' }, disadvantage: { kind: 'keep' } },
  { id: 'builtin:d10-exploding', name: 'd10 exploding', builtIn: true, source: 'template', dice: [{ count: 1, sides: 10 }], crit: 'natural', explode: { dice: 'default', repeats: false, highFaces: 1, lowFaces: 1 } },
  { id: 'builtin:power-roll', name: 'Power roll', builtIn: true, source: 'template', dice: [{ count: 2, sides: 10 }], crit: 'high-total', advantage: { kind: 'number', value: 2 }, disadvantage: { kind: 'number', value: 2 } },
]);

export function defaultForgeDiceSet(): ForgeTemplateDiceSetContract {
  return structuredClone(BUILTIN_DICE_SETS[0]!);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function validateDiceSetProfile(value: unknown): ForgeTemplateDiceSetContract {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string'
    || typeof value.builtIn !== 'boolean' || (value.source !== 'template' && value.source !== 'default-d20')
    || !Array.isArray(value.dice) || value.dice.length < 1 || value.dice.length > 6
    || !['natural', 'roll-under', 'doubles', 'high-total', 'none'].includes(String(value.crit))) {
    throw new Error('The GM Template has an invalid Dice Set profile.');
  }
  let total = 0;
  for (const group of value.dice) {
    if (!isRecord(group) || !Number.isSafeInteger(group.count) || Number(group.count) < 1 || Number(group.count) > 20
      || !Number.isSafeInteger(group.sides) || Number(group.sides) < 2 || Number(group.sides) > 999
      || (group.name !== undefined && (typeof group.name !== 'string' || group.name.length > 40))
      || (group.colour !== undefined && (typeof group.colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(group.colour)))) {
      throw new Error('The GM Template Dice Set contains an invalid dice group.');
    }
    total += Number(group.count);
  }
  if (total > 20) throw new Error('The GM Template Dice Set exceeds the 20-dice set limit.');
  if (value.explode !== undefined) {
    const e = value.explode;
    if (!isRecord(e) || !['default', 'all'].includes(String(e.dice)) || typeof e.repeats !== 'boolean'
      || !Number.isSafeInteger(e.highFaces) || Number(e.highFaces) < 1 || Number(e.highFaces) > 99
      || !Number.isSafeInteger(e.lowFaces) || Number(e.lowFaces) < 0 || Number(e.lowFaces) > 99) {
      throw new Error('The GM Template Dice Set has an invalid explosion rule.');
    }
  }
  for (const side of ['advantage', 'disadvantage'] as const) {
    const rule = value[side];
    if (rule !== undefined && !validAdvantageRule(rule)) throw new Error(`The GM Template Dice Set has an invalid ${side} rule.`);
  }
  return structuredClone(value) as unknown as ForgeTemplateDiceSetContract;
}

function validAdvantageRule(value: unknown): value is ForgeTemplateAdvantageRuleContract {
  if (!isRecord(value)) return false;
  if (value.kind === 'keep') return value.tensOnly === undefined || value.tensOnly === true;
  if (value.kind === 'number') return Number.isSafeInteger(value.value) && Number(value.value) >= 1 && Number(value.value) <= 99;
  return value.kind === 'die' && Number.isSafeInteger(value.sides) && Number(value.sides) >= 2 && Number(value.sides) <= 999
    && (value.name === undefined || (typeof value.name === 'string' && value.name.length <= 40))
    && (value.colour === undefined || (typeof value.colour === 'string' && /^#[0-9a-f]{6}$/i.test(value.colour)));
}
