import { secureRandomInt } from '../../platform/portableCrypto.ts';
import type {
  Comparison, ConstantTerm, DiceTerm, FormulaNode, FormulaTerm, ParsedDiceFormula,
  RolledDie, RolledFormula,
} from './types.ts';
import type { ForgeTemplateAdvantageRuleContract, ForgeTemplateDiceSetContract } from '../../integration/statblock-forge/templateContracts.ts';
import { validateDiceSetProfile } from './diceSets.ts';
import { parseForgeDiceFormula } from './parser.ts';

export type RandomSource = (exclusiveMaximum: number) => number;
const secureRandom: RandomSource = (maximum) => secureRandomInt(maximum);

function meets(value: number, condition: Comparison): boolean {
  switch (condition.operator) {
    case '=': return value === condition.value;
    case '<': return value < condition.value;
    case '<=': return value <= condition.value;
    case '>': return value > condition.value;
    case '>=': return value >= condition.value;
  }
}

interface DieLook { name?: string; colour?: string }
interface ExplosionRule { highFaces: number; lowFaces: number; repeats: boolean }

function sumDie(die: RolledDie, termNegative = false): number {
  // `negative` is the rendered sign relative to the full expression. The
  // expression AST applies the term's sign separately, so restore the die's
  // contribution relative to its own term before summing/keeping/tallying.
  return (die.negative === true) !== termNegative ? -die.value : die.value;
}

function termNegativity(expression: FormulaNode): Map<FormulaTerm, boolean> {
  const result = new Map<FormulaTerm, boolean>();
  const visit = (node: FormulaNode, negative: boolean): void => {
    if (node.kind === 'term') { result.set(node.term, negative); return; }
    if (node.kind === 'negate') { visit(node.operand, !negative); return; }
    visit(node.left, negative);
    visit(node.right, node.operator === '-' ? !negative : negative);
  };
  visit(expression, false);
  return result;
}

function rollTerm(
  term: DiceTerm,
  random: RandomSource,
  options: { defaultExplosion?: ExplosionRule | null; defaultExplosionCount?: number; look?: DieLook; termNegative?: boolean } = {},
): { dice: RolledDie[]; value: number } {
  const dice: RolledDie[] = [];
  const sides = term.fate ? 3 : term.faces;
  const termNegative = options.termNegative === true;
  const dieName = term.fate ? 'dF' : `d${term.faces}`;
  const baseLook = {
    ...(term.label ? { label: term.label } : {}),
    ...(term.name ? { name: term.name } : options.look?.name ? { name: options.look.name } : {}),
    ...(term.colour ? { colour: term.colour } : options.look?.colour ? { colour: options.look.colour } : {}),
    ...(term.advantage ? { advantage: true as const } : {}),
    ...(termNegative ? { negative: true as const } : {}),
  };

  for (let index = 0; index < term.count; index += 1) {
    const first = dice.find((die) => !die.rerolled && !die.exploded);
    if (term.sharedUnits && term.faces === 100 && first && index === term.count - 1) {
      const tens = random(10) * 10;
      const units = first.value % 10;
      dice.push({ die: dieName, value: tens + units || 100, max: 100, sharedUnits: true, ...baseLook });
      continue;
    }

    let value = term.fate ? random(3) - 1 : random(sides) + 1;
    if (term.reroll) {
      let rerolls = 0;
      while (rerolls < term.reroll.limit && meets(value, term.reroll.when)) {
        dice.push({ die: dieName, value, max: term.faces, ...(term.fate ? { min: -1 } : {}), rerolled: true, ...baseLook });
        value = term.fate ? random(3) - 1 : random(sides) + 1;
        rerolls += 1;
      }
    }

    const base: RolledDie = { die: dieName, value, max: term.faces, ...(term.fate ? { min: -1 } : {}), ...baseLook };
    dice.push(base);

    const explicit = term.explode;
    const defaultApplies = !explicit && options.defaultExplosion
      && (options.defaultExplosionCount === undefined || index < options.defaultExplosionCount);
    if (explicit) {
      let previous = value;
      let count = 0;
      while (count < explicit.limit && meets(previous, explicit.when)) {
        previous = term.fate ? random(3) - 1 : random(sides) + 1;
        dice.push({ die: dieName, value: previous, max: term.faces, ...(term.fate ? { min: -1 } : {}), exploded: true, ...baseLook });
        count += 1;
      }
    } else if (defaultApplies && !term.fate) {
      const rule = options.defaultExplosion!;
      const high = Math.max(0, Math.min(rule.highFaces, term.faces - 1));
      const low = Math.max(0, Math.min(rule.lowFaces, term.faces - 1 - high));
      const startsHigh = value > term.faces - high;
      const startsLow = !startsHigh && value <= low;
      if (startsHigh || startsLow) {
        const negative = termNegative !== startsLow;
        // The sign of an explosion can differ from its parent die when a low
        // face explodes downward. Do not let the parent's baseLook.negative
        // overwrite that expression-relative sign (notably with Set-wide
        // `all` explosions on a subtracted term).
        const { negative: _parentNegative, ...explosionLook } = baseLook;
        let previous = value;
        const limit = rule.repeats ? 10 : 1;
        for (let count = 0; count < limit && (count === 0 || previous > term.faces - high); count += 1) {
          previous = random(sides) + 1;
          dice.push({ die: dieName, value: previous, max: term.faces, exploded: true,
            ...explosionLook, ...(negative ? { negative: true as const } : {}) });
        }
      }
    }
  }

  if (term.keep) {
    const eligible = dice.map((die, index) => ({ die, index })).filter(({ die }) => !die.rerolled);
    if (term.keep.chains) {
      const units: Array<{ indices: number[]; value: number }> = [];
      for (const item of eligible) {
        const last = units[units.length - 1];
        if (item.die.exploded && last) {
          last.indices.push(item.index);
          last.value += sumDie(item.die, termNegative);
        } else units.push({ indices: [item.index], value: sumDie(item.die, termNegative) });
      }
      const ranked = [...units].sort((a, b) => {
        const difference = term.keep!.end === 'highest' ? b.value - a.value : a.value - b.value;
        return difference;
      });
      const selected = new Set(ranked.slice(0, term.keep.count));
      for (const unit of units) if (selected.has(unit) !== (term.keep.mode === 'keep')) {
        for (const index of unit.indices) dice[index] = { ...dice[index]!, dropped: true };
      }
    } else {
      const sorted = [...eligible].sort((a, b) => {
        const aValue = sumDie(a.die, termNegative);
        const bValue = sumDie(b.die, termNegative);
        const difference = term.keep!.end === 'highest' ? bValue - aValue : aValue - bValue;
        return difference || a.index - b.index;
      });
      const selected = new Set(sorted.slice(0, term.keep.count).map(({ index }) => index));
      for (const { index } of eligible) {
        const keep = term.keep.mode === 'keep';
        if (selected.has(index) !== keep) dice[index] = { ...dice[index]!, dropped: true };
      }
    }
  }

  if (term.tally) {
    let value = 0;
    dice.forEach((die, index) => {
      if (die.rerolled || die.dropped || !meets(die.value, term.tally!.when)) return;
      dice[index] = { ...die, ...(term.tally!.counts === 'successes' ? { success: true as const } : { failure: true as const }) };
      value += sumDie(die, termNegative) < 0 ? -1 : 1;
    });
    return { dice, value };
  }

  return { dice, value: dice.reduce((sum, die) => sum + (die.rerolled || die.dropped ? 0 : sumDie(die, termNegative)), 0) };
}

interface Fraction { top: bigint; bottom: bigint }
function gcd(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) [a, b] = [b, a % b];
  return a || 1n;
}
function fraction(top: bigint, bottom = 1n): Fraction {
  if (bottom === 0n || top === 0n) return { top: 0n, bottom: 1n };
  const sign = bottom < 0n ? -1n : 1n;
  const common = gcd(top, bottom);
  return { top: top * sign / common, bottom: bottom * sign / common };
}
function operate(operator: '+' | '-' | '*' | '/', left: Fraction, right: Fraction): Fraction {
  switch (operator) {
    case '+': return fraction(left.top * right.bottom + right.top * left.bottom, left.bottom * right.bottom);
    case '-': return fraction(left.top * right.bottom - right.top * left.bottom, left.bottom * right.bottom);
    case '*': return fraction(left.top * right.top, left.bottom * right.bottom);
    case '/': return right.top === 0n ? fraction(0n) : fraction(left.top * right.bottom, left.bottom * right.top);
  }
}
function evaluate(node: FormulaNode, values: ReadonlyMap<FormulaTerm, number>): Fraction {
  if (node.kind === 'term') {
    const value = node.term.kind === 'constant' ? node.term.value : values.get(node.term) ?? 0;
    return fraction(BigInt(value));
  }
  if (node.kind === 'negate') {
    const value = evaluate(node.operand, values);
    return { top: -value.top, bottom: value.bottom };
  }
  return operate(node.operator, evaluate(node.left, values), evaluate(node.right, values));
}

function rollWithOptions(
  parsed: ParsedDiceFormula,
  random: RandomSource,
  options: { set?: ForgeTemplateDiceSetContract; advantage?: 'advantage' | 'disadvantage'; looks?: Array<DieLook | undefined>; explosionDice?: Array<{ count: number; sides: number }> } = {},
): RolledFormula {
  const values = new Map<FormulaTerm, number>();
  const rolls: RolledDie[] = [];
  const set = options.set;
  const remaining = new Map<number, number>();
  const termSigns = termNegativity(parsed.expression);
  const explosionDice = options.explosionDice ?? set?.dice ?? [];
  if (set?.explode?.dice === 'default') for (const group of explosionDice) remaining.set(group.sides, (remaining.get(group.sides) ?? 0) + group.count);
  let diceTermIndex = 0;
  for (const term of parsed.terms) {
    if (term.kind === 'constant') continue;
    const termNegative = termSigns.get(term) === true;
    let defaultExplosionCount = 0;
    const look = options.looks?.[diceTermIndex++];
    if (set?.explode && !term.fate) {
      if (set.explode.dice === 'all') {
        // Forge's `all` rule also applies to negative and advantage-added terms.
        defaultExplosionCount = term.count;
      } else if (!termNegative && !term.advantage) {
        // `default` consumes only the positive default dice groups from the Set.
        const left = remaining.get(term.faces) ?? 0;
        defaultExplosionCount = Math.min(term.count, left);
        remaining.set(term.faces, left - defaultExplosionCount);
      }
    }
    const result = rollTerm(term, random, {
      ...(set?.explode ? { defaultExplosion: { ...set.explode } } : {}),
      defaultExplosionCount,
      ...(look ? { look } : {}),
      termNegative,
    });
    values.set(term, result.value);
    rolls.push(...result.dice);
  }
  const exact = evaluate(parsed.expression, values);
  const totalBigInt = exact.top / exact.bottom;
  if (totalBigInt > 1_000_000_000n || totalBigInt < -1_000_000_000n) throw new Error('Rolled total exceeds the supported range.');
  const total = Number(totalBigInt);
  const modifiers = parsed.linear
    ? parsed.terms.reduce((sum, term) => term.kind === 'constant' ? sum + signedConstant(term, parsed.expression) : sum, 0)
    : 0;
  const result: RolledFormula = {
    formula: parsed.source, rolls, total, modifiers, linear: parsed.linear,
    requestedAdvantage: parsed.requestedAdvantage,
  };
  if (set) {
    result.diceSet = { id: set.id, name: set.name };
    result.crit = critOf(rolls, set);
  }
  if (options.advantage) result.advantage = options.advantage;
  return result;
}

function signedConstant(term: ConstantTerm, node: FormulaNode, sign = 1): number {
  if (node.kind === 'term') return node.term === term ? sign * term.value : 0;
  if (node.kind === 'negate') return signedConstant(term, node.operand, -sign);
  if (node.operator === '+' || node.operator === '-') {
    return signedConstant(term, node.left, sign) + signedConstant(term, node.right, node.operator === '-' ? -sign : sign);
  }
  return 0;
}

function withAdvantage(parsed: ParsedDiceFormula, set: ForgeTemplateDiceSetContract, side: 'advantage' | 'disadvantage'): ParsedDiceFormula {
  const rule = set[side];
  if (!rule) throw new Error(`The selected Forge Dice Set does not define ${side}.`);
  const negativeTerms = termNegativity(parsed.expression);
  const eligible = parsed.terms.filter((term): term is DiceTerm => term.kind === 'dice' && negativeTerms.get(term) !== true && !term.fate && !term.keep && !term.tally && !term.advantage);
  const available = new Map<number, number>();
  for (const term of eligible) available.set(term.faces, (available.get(term.faces) ?? 0) + term.count);
  for (const group of set.dice) {
    const held = available.get(group.sides) ?? 0;
    if (held < group.count) throw new Error(`The formula does not contain the default ${group.count}d${group.sides} required by the ${set.name} Dice Set for ${side}.`);
    available.set(group.sides, held - group.count);
  }
  const target = eligible.find((term) => term.faces === set.dice[0]!.sides);
  if (!target) throw new Error(`The formula cannot apply ${side} using the ${set.name} Dice Set.`);
  if (rule.kind === 'keep') {
    const keepsHighest = (side === 'advantage') !== (set.crit === 'roll-under');
    const changed: DiceTerm = {
      ...target,
      count: target.count + 1,
      keep: { mode: 'keep', end: keepsHighest ? 'highest' : 'lowest', count: target.count, chains: true },
      ...(rule.tensOnly === true && target.faces === 100 && target.count === 1 ? { sharedUnits: true as const } : {}),
    };
    return replaceTermInParsed(parsed, target, changed);
  }
  const subtract = (side === 'disadvantage') !== (rule.kind === 'number' && rule.value < 0);
  if (rule.kind === 'number') {
    const added: ConstantTerm = { kind: 'constant', value: Math.abs(rule.value) };
    return { ...parsed, source: parsed.source, terms: [...parsed.terms, added], expression: { kind: 'operation', operator: subtract ? '-' : '+', left: parsed.expression, right: { kind: 'term', term: added } } };
  }
  const added: DiceTerm = { kind: 'dice', count: 1, faces: rule.sides, advantage: true, ...(rule.name ? { name: rule.name } : {}), ...(rule.colour ? { colour: rule.colour } : {}) };
  return { ...parsed, terms: [...parsed.terms, added], expression: { kind: 'operation', operator: subtract ? '-' : '+', left: parsed.expression, right: { kind: 'term', term: added } } };
}

function replaceNode(node: FormulaNode, from: FormulaTerm, to: FormulaTerm): FormulaNode {
  if (node.kind === 'term') return node.term === from ? { kind: 'term', term: to } : node;
  if (node.kind === 'negate') return { kind: 'negate', operand: replaceNode(node.operand, from, to) };
  return { ...node, left: replaceNode(node.left, from, to), right: replaceNode(node.right, from, to) };
}
function replaceTermInParsed(parsed: ParsedDiceFormula, from: FormulaTerm, to: FormulaTerm): ParsedDiceFormula {
  return { ...parsed, terms: parsed.terms.map((term) => term === from ? to : term), expression: replaceNode(parsed.expression, from, to) };
}

function critOf(rolls: readonly RolledDie[], set: ForgeTemplateDiceSetContract): 'high' | 'low' | null {
  if (set.crit === 'none') return null;
  const taken = new Set<number>();
  const defaults: RolledDie[] = [];
  for (const group of set.dice) for (let n = 0; n < group.count; n += 1) {
    const index = rolls.findIndex((die, i) => !taken.has(i) && !die.negative && !die.exploded && !die.rerolled && !die.dropped && !die.advantage && die.max === group.sides);
    if (index < 0) return null;
    taken.add(index); defaults.push(rolls[index]!);
  }
  if (!defaults.length || !rolls.every((die) => defaults.includes(die) || die.exploded || die.rerolled || die.dropped || die.advantage)) return null;
  const extreme = (best: (die: RolledDie) => boolean, worst: (die: RolledDie) => boolean): 'high' | 'low' | null => {
    if (defaults.some(best)) return 'high';
    return defaults.some(worst) ? 'low' : null;
  };
  switch (set.crit) {
    case 'natural': return extreme((die) => die.value === die.max, (die) => die.value === 1);
    case 'roll-under': return extreme((die) => die.value === 1, (die) => die.value === die.max);
    case 'doubles': return defaults.length >= 2 && defaults.every((die) => die.value === defaults[0]!.value) ? 'high' : null;
    case 'high-total': return defaults.reduce((sum, die) => sum + die.value, 0) >= defaults.reduce((sum, die) => sum + die.max, 0) - 1 ? 'high' : null;
  }
}

export function rollParsedFormula(parsed: ParsedDiceFormula, random: RandomSource = secureRandom): RolledFormula {
  return rollWithOptions(parsed, random);
}

export function rollForgeFormula(source: string, random: RandomSource = secureRandom): RolledFormula {
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) throw new Error(parsed.message);
  return rollParsedFormula(parsed, random);
}

/** Executes a Dice Field with the GM Template's trusted Dice Set profile. */
function completeWithDefaultDice(parsed: ParsedDiceFormula, set: ForgeTemplateDiceSetContract): {
  parsed: ParsedDiceFormula;
  looks: Array<DieLook | undefined>;
} {
  const diceTerms = parsed.terms.filter((term): term is DiceTerm => term.kind === 'dice');
  if (diceTerms.length > 0) {
    // Reuse the GM-selected Set Dice appearance for terms matching its default
    // groups. The host still owns the actual Set Dice contract and roll rules.
    const signs = termNegativity(parsed.expression);
    const looks: Array<DieLook | undefined> = Array.from({ length: diceTerms.length }, () => undefined);
    const assigned = new Set<number>();
    for (const group of set.dice) {
      let remaining = group.count;
      for (let index = 0; index < diceTerms.length && remaining > 0; index += 1) {
        const term = diceTerms[index]!;
        if (assigned.has(index) || term.faces !== group.sides || term.fate || term.keep || term.tally || term.advantage || signs.get(term) === true) continue;
        looks[index] = { ...(group.name ? { name: group.name } : {}), ...(group.colour ? { colour: group.colour } : {}) };
        assigned.add(index);
        remaining -= term.count;
      }
    }
    return { parsed, looks };
  }
  const defaultFormula = set.dice.map((group) => `${group.count}d${group.sides}`).join('+');
  if (!defaultFormula) throw new Error('The selected Forge Dice Set has no default dice.');
  const modifier = parsed.source.replace(/\s+(?![^[]*\])/g, '');
  const completed = modifier === '' ? defaultFormula
    : /^[+-]/.test(modifier) ? `${defaultFormula}${modifier}` : `${defaultFormula}+${modifier}`;
  const completedParse = parseForgeDiceFormula(completed);
  if (!completedParse.ok) throw new Error(completedParse.message);
  return {
    parsed: { ...completedParse, requestedAdvantage: parsed.requestedAdvantage },
    looks: set.dice.map((die) => ({ ...(die.name ? { name: die.name } : {}), ...(die.colour ? { colour: die.colour } : {}) })),
  };
}

/** Completes a bonus-only link (for example +5) using the trusted Template Dice Set. */
export function completeForgeFormulaWithDiceSet(source: string, rawSet: ForgeTemplateDiceSetContract): string {
  const set = validateDiceSetProfile(rawSet);
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) throw new Error(parsed.message);
  const completed = completeWithDefaultDice(parsed, set).parsed;
  const suffix = parsed.requestedAdvantage === 'advantage' ? ' adv'
    : parsed.requestedAdvantage === 'disadvantage' ? ' dis' : '';
  return `${completed.source}${suffix}`;
}

/** Executes a Dice Field with the GM Template's trusted Dice Set profile. */
export function rollForgeFormulaWithDiceSet(
  source: string,
  rawSet: ForgeTemplateDiceSetContract,
  random: RandomSource = secureRandom,
): RolledFormula {
  const set = validateDiceSetProfile(rawSet);
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) throw new Error(parsed.message);
  const completed = completeWithDefaultDice(parsed, set);
  const side = completed.parsed.requestedAdvantage;
  const prepared = side ? withAdvantage(completed.parsed, set, side) : completed.parsed;
  const explosionDice = [...set.dice.map((group) => ({ ...group }))];
  if (side && set[side]?.kind === 'keep' && explosionDice[0]) explosionDice[0] = { ...explosionDice[0], count: explosionDice[0].count + 1 };
  return rollWithOptions(prepared, random, {
    set,
    looks: completed.looks,
    explosionDice,
    ...(side ? { advantage: side } : {}),
  });
}
