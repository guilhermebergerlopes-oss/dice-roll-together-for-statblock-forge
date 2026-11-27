/** Structured dice-pool input for ordinary rolls. The host constructs the formula. */
export const MANUAL_DIE_TYPES = [4, 6, 8, 10, 12, 20, 100, '%', 'F'] as const;
export type ManualDieType = number | '%' | 'F';
export type ManualDicePool = Partial<Record<ManualDieType, number>>;
export type ManualAdvantage = 'advantage' | 'disadvantage';
export type ManualComparison = '=' | '<' | '<=' | '>' | '>=';

export interface ManualDicePoolOptions {
  /** Resolved using the selected character's GM-trusted Template Dice Set. */
  advantage?: ManualAdvantage;
  /** Die group receiving Forge-style per-term modifiers and optional label. */
  targetDie?: ManualDieType;
  label?: string;
  keepDrop?: { mode: 'keep' | 'drop'; end: 'highest' | 'lowest'; count: number };
  reroll?: { mode: 'once' | 'repeat'; operator: ManualComparison; value: number };
  explode?: { mode: 'once' | 'repeat'; operator: '>' | '>='; value: number };
  tally?: { mode: 'successes' | 'failures'; operator: ManualComparison; value: number };
  arithmetic?: { operator: 'multiply' | 'divide'; value: number };
}

export const MAX_MANUAL_POOL_DICE = 20;
export const MAX_MANUAL_POOL_MODIFIER = 999;
const COMPARISONS = new Set<ManualComparison>(['=', '<', '<=', '>', '>=']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function dieToken(type: ManualDieType): string {
  if (type === 'F') return 'dF';
  if (type === '%') return 'd%';
  return `d${type}`;
}

function isManualDieType(value: unknown): value is ManualDieType {
  return value === 'F' || value === '%' || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 2 && value <= 999);
}

/** Includes ordinary dice and any custom face counts supplied by a Forge Set Dice. */
export function getManualDicePoolTypes(pool: ManualDicePool): ManualDieType[] {
  const numeric = Object.keys(pool).filter((key) => /^\d+$/.test(key)).map(Number)
    .filter((faces) => (pool[faces] ?? 0) > 0).sort((a, b) => a - b);
  const result: ManualDieType[] = [...numeric];
  if ((pool['%'] ?? 0) > 0) result.push('%');
  if ((pool.F ?? 0) > 0) result.push('F');
  return result;
}

/** Normalize and validate counts before they cross the network boundary. */
export function normalizeManualDicePool(value: unknown): ManualDicePool {
  if (!isRecord(value)) throw new Error('Choose dice for the pool.');
  const normalized: ManualDicePool = {};
  let total = 0;
  for (const [key, rawCount] of Object.entries(value)) {
    const type: ManualDieType | null = key === 'F' || key === '%' ? key : /^\d+$/.test(key) ? Number(key) : null;
    if (type === null || !isManualDieType(type)) throw new Error(`Unsupported die type: ${key === 'F' ? 'dF' : key === '%' ? 'd%' : `d${key}`}.`);
    if (!Number.isSafeInteger(rawCount) || Number(rawCount) < 0 || Number(rawCount) > MAX_MANUAL_POOL_DICE) {
      throw new Error('Each die count must be a whole number from 0 to 20.');
    }
    if (Number(rawCount) > 0) normalized[type] = Number(rawCount);
    total += Number(rawCount);
  }
  if (total < 1) throw new Error('Add at least one die to the pool.');
  if (total > MAX_MANUAL_POOL_DICE) throw new Error(`A dice pool can contain at most ${MAX_MANUAL_POOL_DICE} dice.`);
  return normalized;
}

function numericFaces(type: ManualDieType): number | null {
  if (type === 'F') return null;
  return type === '%' ? 100 : type;
}

function validateComparison(value: unknown): asserts value is ManualComparison {
  if (typeof value !== 'string' || !COMPARISONS.has(value as ManualComparison)) throw new Error('Choose a valid comparison operator.');
}

function validateThreshold(value: unknown, type: ManualDieType, allowZero = false): number {
  const max = numericFaces(type);
  if (max === null) throw new Error('Numeric thresholds are not available for Fate dice.');
  if (!Number.isSafeInteger(value) || Number(value) < (allowZero ? 0 : 1) || Number(value) > max) {
    throw new Error(`The threshold for ${dieToken(type)} must be ${allowZero ? '0' : '1'} to ${max}.`);
  }
  return Number(value);
}

function normalizeOptions(value: unknown, pool: ManualDicePool): ManualDicePoolOptions {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw new Error('The dice-pool options are invalid.');
  const allowed = new Set(['advantage', 'targetDie', 'label', 'keepDrop', 'reroll', 'explode', 'tally', 'arithmetic']);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error('The dice-pool options contain an unsupported property.');
  const result: ManualDicePoolOptions = {};
  if (value.advantage !== undefined) {
    if (value.advantage !== 'advantage' && value.advantage !== 'disadvantage') throw new Error('Choose advantage or disadvantage.');
    result.advantage = value.advantage;
  }
  const hasDieModifiers = ['label', 'keepDrop', 'reroll', 'explode', 'tally'].some((key) => value[key] !== undefined);
  let targetDie: ManualDieType | undefined;
  if (hasDieModifiers) {
    if (!isManualDieType(value.targetDie) || !(pool[value.targetDie] ?? 0)) throw new Error('Choose a die in the pool to receive the Forge modifiers.');
    targetDie = value.targetDie;
    result.targetDie = targetDie;
  } else if (value.targetDie !== undefined) {
    if (!isManualDieType(value.targetDie) || !(pool[value.targetDie] ?? 0)) throw new Error('The selected modifier die is not in the pool.');
    result.targetDie = value.targetDie;
    targetDie = value.targetDie;
  }

  if (value.label !== undefined) {
    if (typeof value.label !== 'string' || !/^[\p{L}\p{N} '\-]{1,24}$/u.test(value.label.trim())) {
      throw new Error('A dice group label must contain 1 to 24 letters, numbers, spaces, apostrophes or hyphens.');
    }
    result.label = value.label.trim();
  }

  if (value.keepDrop !== undefined) {
    if (!isRecord(value.keepDrop) || (value.keepDrop.mode !== 'keep' && value.keepDrop.mode !== 'drop')
      || (value.keepDrop.end !== 'highest' && value.keepDrop.end !== 'lowest')
      || !Number.isSafeInteger(value.keepDrop.count) || Number(value.keepDrop.count) < 1 || Number(value.keepDrop.count) > MAX_MANUAL_POOL_DICE) {
      throw new Error('Keep/Drop must specify a valid mode, direction and count from 1 to 20.');
    }
    if (Number(value.keepDrop.count) > (pool[targetDie!] ?? 0)) throw new Error('Keep/Drop count cannot exceed the number of selected target dice.');
    result.keepDrop = { mode: value.keepDrop.mode, end: value.keepDrop.end, count: Number(value.keepDrop.count) };
  }
  if (value.reroll !== undefined) {
    if (!isRecord(value.reroll) || (value.reroll.mode !== 'once' && value.reroll.mode !== 'repeat')) throw new Error('Choose a valid reroll mode.');
    validateComparison(value.reroll.operator);
    result.reroll = { mode: value.reroll.mode, operator: value.reroll.operator, value: validateThreshold(value.reroll.value, targetDie!) };
  }
  if (value.explode !== undefined) {
    if (!isRecord(value.explode) || (value.explode.mode !== 'once' && value.explode.mode !== 'repeat')
      || (value.explode.operator !== '>' && value.explode.operator !== '>=')) throw new Error('Choose a valid explosion mode and comparison.');
    result.explode = { mode: value.explode.mode, operator: value.explode.operator, value: validateThreshold(value.explode.value, targetDie!) };
  }
  if (value.tally !== undefined) {
    if (!isRecord(value.tally) || (value.tally.mode !== 'successes' && value.tally.mode !== 'failures')) throw new Error('Choose a valid success/failure tally mode.');
    validateComparison(value.tally.operator);
    result.tally = { mode: value.tally.mode, operator: value.tally.operator, value: validateThreshold(value.tally.value, targetDie!, true) };
  }
  if (value.arithmetic !== undefined) {
    if (!isRecord(value.arithmetic) || (value.arithmetic.operator !== 'multiply' && value.arithmetic.operator !== 'divide')
      || !Number.isSafeInteger(value.arithmetic.value) || Number(value.arithmetic.value) < 2 || Number(value.arithmetic.value) > 99) {
      throw new Error('The total multiplier/divisor must be a whole number from 2 to 99.');
    }
    result.arithmetic = { operator: value.arithmetic.operator, value: Number(value.arithmetic.value) };
  }
  return result;
}

/** Build a host-side formula from typed controls; no formula text is accepted from the client. */
export function buildManualDicePoolFormula(
  value: unknown,
  modifier: unknown = 0,
  rawOptions?: unknown,
): string {
  const pool = normalizeManualDicePool(value);
  if (!Number.isSafeInteger(modifier) || Number(modifier) < -MAX_MANUAL_POOL_MODIFIER || Number(modifier) > MAX_MANUAL_POOL_MODIFIER) {
    throw new Error(`The modifier must be a whole number between -${MAX_MANUAL_POOL_MODIFIER} and ${MAX_MANUAL_POOL_MODIFIER}.`);
  }
  const options = normalizeOptions(rawOptions, pool);
  const terms = getManualDicePoolTypes(pool)
    .map((type) => {
      let term = `${pool[type]}${dieToken(type)}`;
      if (options.targetDie === type) {
        if (options.label) term += `[${options.label}]`;
        if (options.reroll) term += `r${options.reroll.mode === 'once' ? 'o' : 'r'}${options.reroll.operator === '=' ? '' : options.reroll.operator}${options.reroll.value}`;
        if (options.explode) term += `x${options.explode.mode === 'once' ? 'o' : ''}${options.explode.operator}${options.explode.value}`;
        if (options.keepDrop) term += `${options.keepDrop.mode === 'keep' ? 'k' : 'd'}${options.keepDrop.end === 'highest' ? 'h' : 'l'}${options.keepDrop.count}`;
        if (options.tally) term += `c${options.tally.mode === 'successes' ? 's' : 'f'}${options.tally.operator}${options.tally.value}`;
      }
      return term;
    });
  const bonus = Number(modifier);
  if (bonus > 0) terms.push(String(bonus));
  else if (bonus < 0) terms.push(String(bonus));
  let formula = terms.join('+').replace(/\+\-/g, '-');
  if (options.arithmetic) formula = `(${formula})${options.arithmetic.operator === 'multiply' ? '*' : '/'}${options.arithmetic.value}`;
  if (options.advantage) formula += ` ${options.advantage === 'advantage' ? 'adv' : 'dis'}`;
  if (formula.length > 500) throw new Error('The dice-pool options create an expression that is too long.');
  return formula;
}

/** Public client-side validation for the typed pool/options request. */
export function normalizeManualDicePoolOptions(value: unknown, pool: ManualDicePool): ManualDicePoolOptions {
  return normalizeOptions(value, normalizeManualDicePool(pool));
}
