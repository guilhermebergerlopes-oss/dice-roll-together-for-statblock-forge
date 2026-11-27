import { parseForgeRawFormula } from '../core/formula/parser.ts';
import { rollParsedFormula, type RandomSource } from '../core/formula/roller.ts';
import type { FormulaNode, FormulaTerm, ParsedDiceFormula, FormulaErrorCode } from '../core/formula/types.ts';

export const FORGE_REST_FORMULA_LIMITS = Object.freeze({
  sourceCharacters: 100,
  diceCount: 999,
  constantMagnitude: 9_999,
});

export type RestFormulaLookup = (path: string) => unknown;
export type RestFormulaProblem =
  | { kind: 'missing-reference'; field: string }
  | { kind: 'not-whole'; field: string }
  | { kind: 'limits'; code?: FormulaErrorCode }
  | { kind: 'syntax' }
  | { kind: 'requires-dice' };

export interface FilledRestFormula {
  ok: true;
  source: string;
  formula: string;
  parsed: ParsedDiceFormula;
  containsDice: boolean;
}

export interface FailedRestFormula {
  ok: false;
  problem: RestFormulaProblem;
}

export type RestFormulaFill = FilledRestFormula | FailedRestFormula;
export type RestFormulaRoller = (formula: string, label: string) => number | null;
export type RestFormulaValue = { value: number } | { reason: RestFormulaProblem['kind'] | 'roll-failed' | 'dice-roll-unavailable'; field?: string };

const AT_REFERENCE = /^@([A-Za-z_](?:[\w-]*\w)?(?:\.\w(?:[\w-]*\w)?)*)/;
const DICE_AFTER = /^[ \t]*[dD](?:\d|%|[fF](?![A-Za-z]))/;
const SPACES = /^[ \t]*/;

function wholeNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null;
  if (typeof value !== 'string' || !/^\s*[+-]?\d{1,15}\s*$/.test(value)) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function referenceAt(text: string, offset: number): { path: string; end: number; explicit: boolean } | null {
  if (text[offset] === '{') {
    const close = text.indexOf('}', offset + 1);
    if (close < 0) return null;
    const path = text.slice(offset + 1, close);
    return /^[A-Za-z_](?:[\w-]*\w)?(?:\.\w(?:[\w-]*\w)?)*$/.test(path)
      ? { path, end: close + 1, explicit: true }
      : null;
  }
  if (text[offset] !== '@') return null;
  const match = AT_REFERENCE.exec(text.slice(offset));
  return match?.[1] ? { path: match[1], end: offset + match[0].length, explicit: false } : null;
}

type ReferenceRead = { path: string; value: unknown; end: number } | { missing: string; end: number } | null;

function readReference(text: string, offset: number, lookup: RestFormulaLookup): ReferenceRead {
  const ref = referenceAt(text, offset);
  if (!ref) return null;
  const wholeValue = lookup(ref.path);
  if (wholeValue !== undefined && wholeValue !== null) return { path: ref.path, value: wholeValue, end: ref.end };
  if (ref.explicit) return { missing: ref.path, end: ref.end };

  // Forge permits @fieldd6 when the declared Field is named `field`.
  for (let split = ref.path.length - 1; split > 0; split -= 1) {
    const field = ref.path.slice(0, split);
    if (field.endsWith('.') || field.endsWith('-')) continue;
    const after = ref.path[split];
    if (after !== 'd' && after !== 'D') continue;
    if (!DICE_AFTER.test(text.slice(offset + 1 + split))) continue;
    const value = lookup(field);
    if (value !== undefined && value !== null) return { path: field, value, end: offset + 1 + split };
  }
  return { missing: ref.path, end: ref.end };
}

/**
 * Fills the explicit reference syntax used by Forge Rest Formula (`@path` and `{path}`).
 * Bare Field references are deliberately not enabled here: that is Dice Formula behavior,
 * not the Rest Formula contract in Forge 0.5.12.
 */
export function fillForgeRestFormula(source: string, lookup: RestFormulaLookup): RestFormulaFill {
  if (typeof source !== 'string' || !source.trim()) return { ok: false, problem: { kind: 'syntax' } };
  if (source.length > FORGE_REST_FORMULA_LIMITS.sourceCharacters) return { ok: false, problem: { kind: 'limits' } };

  const text = source.trim();
  let formula = '';
  let cursor = 0;
  while (cursor < text.length) {
    const character = text[cursor]!;
    if (character === '[') {
      const close = text.indexOf(']', cursor);
      const end = close < 0 ? text.length : close + 1;
      formula += text.slice(cursor, end);
      cursor = end;
      continue;
    }

    const reference = readReference(text, cursor, lookup);
    if (!reference) {
      formula += character;
      cursor += 1;
      continue;
    }
    if ('missing' in reference) return { ok: false, problem: { kind: 'missing-reference', field: reference.missing } };

    const value = wholeNumber(reference.value);
    if (value === null) return { ok: false, problem: { kind: 'not-whole', field: reference.path } };
    const suffix = text.slice(reference.end);
    const isDiceCount = DICE_AFTER.test(suffix);
    if (isDiceCount) {
      if (value < 0 || value > FORGE_REST_FORMULA_LIMITS.diceCount) return { ok: false, problem: { kind: 'limits' } };
      formula += String(value);
      cursor = reference.end + (SPACES.exec(suffix)?.[0].length ?? 0);
    } else {
      if (Math.abs(value) > FORGE_REST_FORMULA_LIMITS.constantMagnitude) return { ok: false, problem: { kind: 'limits' } };
      formula += `(${value})`;
      cursor = reference.end;
    }
  }

  const parsed = parseForgeRawFormula(formula);
  if (!parsed.ok) {
    return {
      ok: false,
      problem: ['length', 'terms', 'dice', 'faces', 'depth', 'total', 'modifier'].includes(parsed.code)
        ? { kind: 'limits', code: parsed.code }
        : { kind: 'syntax' },
    };
  }
  return {
    ok: true,
    source: text,
    formula: parsed.source,
    parsed,
    containsDice: parsed.terms.some((term) => term.kind === 'dice'),
  };
}

/** Counter `regain` is stricter than ordinary Rest Formula: it must actually roll dice. */
export function fillForgeCounterRegainFormula(source: string, lookup: RestFormulaLookup): RestFormulaFill {
  const filled = fillForgeRestFormula(source, lookup);
  if (!filled.ok) return filled;
  return filled.containsDice ? filled : { ok: false, problem: { kind: 'requires-dice' } };
}

export function evaluateFilledForgeRestFormula(
  filled: FilledRestFormula,
  label: string,
  options: { roll?: RestFormulaRoller; random?: RandomSource } = {},
): RestFormulaValue {
  if (!filled.containsDice) {
    try {
      return { value: rollParsedFormula(filled.parsed, options.random).total };
    } catch {
      return { reason: 'syntax' };
    }
  }
  if (options.roll) {
    const result = options.roll(filled.formula, label);
    return typeof result === 'number' && Number.isSafeInteger(result)
      ? { value: result }
      : { reason: 'roll-failed' };
  }
  try {
    return { value: rollParsedFormula(filled.parsed, options.random).total };
  } catch {
    return { reason: 'roll-failed' };
  }
}

export function evaluateForgeRestFormula(
  source: string,
  lookup: RestFormulaLookup,
  label: string,
  options: { roll?: RestFormulaRoller; random?: RandomSource } = {},
): RestFormulaValue {
  const filled = fillForgeRestFormula(source, lookup);
  if (!filled.ok) return {
    reason: filled.problem.kind,
    ...('field' in filled.problem && filled.problem.field ? { field: filled.problem.field } : {}),
  };
  return evaluateFilledForgeRestFormula(filled, label, options);
}


function serializeScaledTerm(term: FormulaTerm, units: number): string | null {
  if (term.kind === 'constant') {
    const value = term.value * units;
    const label = term.label ? `[${term.label}]` : '';
    if (!Number.isSafeInteger(value)) return null;
    return Math.abs(value) <= 9_999 ? `${value}${label}` : `${units}*${term.value}${label}`;
  }
  const count = term.count * units;
  if (!Number.isSafeInteger(count) || count < 0 || count > 999) return null;
  const sides = term.fate ? 'F' : term.faces === 100 ? '%' : String(term.faces);
  const countText = count === 1 ? '' : String(count);
  let result = `${countText}d${sides}`;
  if (term.reroll) {
    const { operator, value } = term.reroll.when;
    const comparison = operator === '=' ? '' : operator;
    result += `${term.reroll.limit > 1 ? 'rr' : 'r'}${comparison}${value === 1 && operator === '=' ? '' : value}`;
  }
  if (term.explode) {
    const { value } = term.explode.when;
    const atMaximum = value === term.faces;
    if (atMaximum) result += term.explode.limit > 1 ? (term.explode.limit >= 10 ? '!i' : `!${term.explode.limit}`) : '!';
    else result += `${term.explode.limit === 1 ? 'xo' : 'x'}>=${value}`;
  }
  if (term.keep) {
    const direction = term.keep.end === 'highest' ? 'h' : 'l';
    result += `${term.keep.mode === 'keep' ? 'k' : 'd'}${direction}${term.keep.count}`;
  }
  if (term.tally) {
    const prefix = term.tally.counts === 'successes' ? 'cs' : 'cf';
    const { operator, value } = term.tally.when;
    result += `${prefix}${operator}${value}`;
  }
  if (term.label) result += `[${term.label}]`;
  return result;
}

function serializeScaledNode(node: FormulaNode, units: number): string | null {
  if (node.kind === 'term') return serializeScaledTerm(node.term, units);
  if (node.kind === 'negate') {
    const operand = serializeScaledNode(node.operand, units);
    return operand === null ? null : `-(${operand})`;
  }
  const left = serializeScaledNode(node.left, units);
  const right = serializeScaledNode(node.right, units);
  return left === null || right === null ? null : `(${left})${node.operator}(${right})`;
}

/**
 * Builds the total formula for spending several units of a Forge Rest `spend` rule.
 * Linear expressions scale each die count and constant, matching the Forge/Atlas behavior.
 * Non-linear expressions or expressions with Keep/Drop repeat the original expression per unit.
 */
export function combineForgeRestSpendFormula(unit: FilledRestFormula, units: number): RestFormulaFill {
  if (!Number.isSafeInteger(units) || units < 1 || units > 1_000_000) return { ok: false, problem: { kind: 'limits' } };
  if (units === 1) return unit;

  const canScaleLinearly = unit.parsed.linear && !unit.parsed.terms.some((term) => term.kind === 'dice' && term.keep !== undefined);
  let candidate: string | null = unit.containsDice ? null : `${units}*(${unit.formula})`;
  if (candidate === null && canScaleLinearly) candidate = serializeScaledNode(unit.parsed.expression, units);

  if (candidate === null) {
    const termCount = unit.parsed.terms.length * units;
    const diceCount = unit.parsed.terms.reduce((sum, term) => sum + (term.kind === 'dice' ? term.count : 0), 0) * units;
    if (termCount > 20 || diceCount > 100) return { ok: false, problem: { kind: 'limits' } };
    const requiredLength = units * (unit.formula.length + 2) + (units - 1);
    if (requiredLength > 100) return { ok: false, problem: { kind: 'limits' } };
    candidate = Array.from({ length: units }, () => `(${unit.formula})`).join('+');
  }

  const checked = fillForgeRestFormula(candidate, () => undefined);
  return checked;
}
