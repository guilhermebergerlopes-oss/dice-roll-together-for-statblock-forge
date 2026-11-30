import type { RolledDie } from './types.ts';

export type PostRollComparisonOperator = '=' | '<' | '<=' | '>' | '>=';

export interface PostRollComparison {
  operator: PostRollComparisonOperator;
  value: number;
}

interface PostRollRuleBase {
  id: string;
}

export type PostRollRule =
  | (PostRollRuleBase & {
      type: 'success-count';
      when: PostRollComparison;
      successesPerDie: number;
    })
  | (PostRollRuleBase & {
      type: 'cancel-successes';
      successWhen: PostRollComparison;
      failureWhen: PostRollComparison;
      successesPerSuccess: number;
      cancelsPerFailure: number;
    })
  | (PostRollRuleBase & {
      type: 'matching-sets';
      matchSize: number;
      face: number | null;
      successesPerSet: number;
    })
  | (PostRollRuleBase & {
      type: 'sum-combination';
      target: number;
      successesPerGroup: number;
    })
  | (PostRollRuleBase & {
      type: 'total-threshold';
      target: number;
      step: number;
      successesPerStep: number;
    })
  | (PostRollRuleBase & {
      type: 'highest-lowest';
      pick: 'highest' | 'lowest';
      when: PostRollComparison;
      successes: number;
    })
  | (PostRollRuleBase & {
      type: 'sequence';
      length: number;
      direction: 'ascending' | 'descending';
      successesPerSequence: number;
    });

export interface PostRollRuleResult {
  id: string;
  type: PostRollRule['type'];
  successes: number;
  detail: string;
}

export interface PostRollEvaluation {
  /** Net successes after additive and cancellation rules, never below zero. */
  successes: number;
  /** Signed result before clamping; useful for explaining cancellation. */
  netSuccesses: number;
  rules: PostRollRuleResult[];
  diceCount: number;
}

const MAX_RULES = 12;
const MAX_TARGET = 100_000;
const MAX_SUCCESS_VALUE = 1000;
const SUM_SEARCH_BUDGET = 50_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isInt(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
}

function isComparison(value: unknown): value is PostRollComparison {
  return isRecord(value)
    && ['=', '<', '<=', '>', '>='].includes(String(value.operator))
    && isInt(value.value, 0, MAX_TARGET);
}

/** Strictly validates persisted Template rule data before the GM accepts it as executable. */
export function isPostRollRules(value: unknown): value is PostRollRule[] {
  if (!Array.isArray(value) || value.length > MAX_RULES) return false;
  const ids = new Set<string>();
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(raw.id) || ids.has(raw.id)) return false;
    ids.add(raw.id);
    switch (raw.type) {
      case 'success-count':
        if (!isComparison(raw.when) || !isInt(raw.successesPerDie, 1, MAX_SUCCESS_VALUE)) return false;
        break;
      case 'cancel-successes':
        if (!isComparison(raw.successWhen) || !isComparison(raw.failureWhen)
          || !isInt(raw.successesPerSuccess, 1, MAX_SUCCESS_VALUE)
          || !isInt(raw.cancelsPerFailure, 1, MAX_SUCCESS_VALUE)) return false;
        break;
      case 'matching-sets':
        if (!isInt(raw.matchSize, 2, 20)
          || (raw.face !== null && !isInt(raw.face, 1, MAX_TARGET))
          || !isInt(raw.successesPerSet, 1, MAX_SUCCESS_VALUE)) return false;
        break;
      case 'sum-combination':
        if (!isInt(raw.target, 1, MAX_TARGET) || !isInt(raw.successesPerGroup, 1, MAX_SUCCESS_VALUE)) return false;
        break;
      case 'total-threshold':
        if (!isInt(raw.target, 0, MAX_TARGET) || !isInt(raw.step, 1, MAX_TARGET)
          || !isInt(raw.successesPerStep, 1, MAX_SUCCESS_VALUE)) return false;
        break;
      case 'highest-lowest':
        if ((raw.pick !== 'highest' && raw.pick !== 'lowest') || !isComparison(raw.when)
          || !isInt(raw.successes, 1, MAX_SUCCESS_VALUE)) return false;
        break;
      case 'sequence':
        if (!isInt(raw.length, 2, 20) || (raw.direction !== 'ascending' && raw.direction !== 'descending')
          || !isInt(raw.successesPerSequence, 1, MAX_SUCCESS_VALUE)) return false;
        break;
      default:
        return false;
    }
  }
  return true;
}

function meets(value: number, condition: PostRollComparison): boolean {
  switch (condition.operator) {
    case '=': return value === condition.value;
    case '<': return value < condition.value;
    case '<=': return value <= condition.value;
    case '>': return value > condition.value;
    case '>=': return value >= condition.value;
  }
}

function eligibleDice(rolls: readonly RolledDie[]): RolledDie[] {
  return rolls.filter((die) => Number.isFinite(die.value)
    && die.rerolled !== true && die.dropped !== true && die.negative !== true);
}

function countSumCombinations(dice: readonly RolledDie[], target: number): number {
  // This is a bounded maximum set-packing search: unlike a greedy first-fit,
  // it considers every distinct group containing the current pivot die.
  const memo = new Map<string, number>();
  let visited = 0;

  const solve = (input: readonly number[]): number => {
    const values = input.filter((value) => Number.isFinite(value) && value > 0 && value <= target)
      .sort((a, b) => b - a);
    const total = values.reduce((sum, value) => sum + value, 0);
    const upperBound = Math.floor(total / target);
    if (upperBound === 0 || values.length < 2 && values[0] !== target) return 0;

    const key = values.join(',');
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    visited += 1;
    if (visited > SUM_SEARCH_BUDGET) {
      throw new Error('Post-roll sum-combination search exceeded its safety limit. Use fewer dice or a simpler target.');
    }

    // Either the largest remaining die is unused, or it belongs to one group.
    let best = solve(values.slice(1));
    if (best < upperBound) {
      const pivot = values[0]!;
      const selected = [0];
      const enumerate = (start: number, remaining: number): boolean => {
        if (remaining === 0) {
          const selectedSet = new Set(selected);
          const leftover = values.filter((_, index) => !selectedSet.has(index));
          best = Math.max(best, 1 + solve(leftover));
          return best >= upperBound;
        }

        let previous = -1;
        for (let index = start; index < values.length; index += 1) {
          const value = values[index]!;
          if (value === previous || value > remaining) continue;
          previous = value;
          visited += 1;
          if (visited > SUM_SEARCH_BUDGET) {
            throw new Error('Post-roll sum-combination search exceeded its safety limit. Use fewer dice or a simpler target.');
          }
          selected.push(index);
          const stop = enumerate(index + 1, remaining - value);
          selected.pop();
          if (stop) return true;
        }
        return false;
      };
      if (pivot <= target) enumerate(1, target - pivot);
    }

    memo.set(key, best);
    return best;
  };

  return solve(dice.map((die) => die.value));
}

function countSequences(dice: readonly RolledDie[], length: number, direction: 'ascending' | 'descending'): number {
  const counts = new Map<number, number>();
  for (const die of dice) counts.set(die.value, (counts.get(die.value) ?? 0) + 1);
  const keys = [...counts.keys()].sort((a, b) => direction === 'ascending' ? a - b : b - a);
  let sequences = 0;
  for (const start of keys) {
    while ((counts.get(start) ?? 0) > 0) {
      const run = Array.from({ length }, (_, index) => start + (direction === 'ascending' ? index : -index));
      if (!run.every((value) => (counts.get(value) ?? 0) > 0)) {
        counts.set(start, 0);
        break;
      }
      for (const value of run) counts.set(value, (counts.get(value) ?? 0) - 1);
      sequences += 1;
    }
  }
  return sequences;
}

/** Evaluates a Template-approved set of rules against the final individual die results. */
export function evaluatePostRollRules(rolls: readonly RolledDie[], rules: readonly PostRollRule[]): PostRollEvaluation {
  if (rules.length > MAX_RULES || !isPostRollRules(rules)) throw new Error('The post-roll rules are invalid.');
  const dice = eligibleDice(rolls);
  const values = dice.map((die) => die.value);
  const details: PostRollRuleResult[] = [];
  let netSuccesses = 0;

  for (const rule of rules) {
    let successes = 0;
    let detail = '';
    switch (rule.type) {
      case 'success-count': {
        const matches = values.filter((value) => meets(value, rule.when)).length;
        successes = matches * rule.successesPerDie;
        detail = `${matches} dice met ${rule.when.operator} ${rule.when.value}`;
        break;
      }
      case 'cancel-successes': {
        const successDice = values.filter((value) => meets(value, rule.successWhen)).length;
        const failureDice = values.filter((value) => meets(value, rule.failureWhen)).length;
        successes = successDice * rule.successesPerSuccess - failureDice * rule.cancelsPerFailure;
        detail = `${successDice} successes, ${failureDice} failures`;
        break;
      }
      case 'matching-sets': {
        const counts = new Map<number, number>();
        for (const value of values) {
          if (rule.face !== null && value !== rule.face) continue;
          counts.set(value, (counts.get(value) ?? 0) + 1);
        }
        const sets = [...counts.values()].reduce((sum, count) => sum + Math.floor(count / rule.matchSize), 0);
        successes = sets * rule.successesPerSet;
        detail = rule.face === null
          ? `${sets} matching set(s) of ${rule.matchSize}`
          : `${sets} set(s) of ${rule.matchSize} matching ${rule.face}`;
        break;
      }
      case 'sum-combination': {
        const groups = countSumCombinations(dice, rule.target);
        successes = groups * rule.successesPerGroup;
        detail = `${groups} disjoint combination(s) summed to ${rule.target}`;
        break;
      }
      case 'total-threshold': {
        const total = values.reduce((sum, value) => sum + value, 0);
        const steps = total < rule.target ? 0 : 1 + Math.floor((total - rule.target) / rule.step);
        successes = steps * rule.successesPerStep;
        detail = `Dice total ${total}; threshold ${rule.target}, step ${rule.step}`;
        break;
      }
      case 'highest-lowest': {
        if (values.length > 0) {
          const picked = rule.pick === 'highest' ? Math.max(...values) : Math.min(...values);
          successes = meets(picked, rule.when) ? rule.successes : 0;
          detail = `${rule.pick} die was ${picked}`;
        } else detail = 'No eligible dice';
        break;
      }
      case 'sequence': {
        const sequences = countSequences(dice, rule.length, rule.direction);
        successes = sequences * rule.successesPerSequence;
        detail = `${sequences} ${rule.direction} sequence(s) of ${rule.length}`;
        break;
      }
    }
    netSuccesses += successes;
    details.push({ id: rule.id, type: rule.type, successes, detail });
  }

  return {
    successes: Math.max(0, netSuccesses),
    netSuccesses,
    rules: details,
    diceCount: dice.length,
  };
}
