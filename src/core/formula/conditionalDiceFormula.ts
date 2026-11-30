/** Safe pre-roll conditionals selecting one complete Forge Dice Formula. */

type Atom = number | boolean;
type Token = { type: 'number' | 'boolean' | 'name' | 'operator' | 'end'; value: string | number | boolean };

export interface ConditionalParts { condition: string; whenTrue: string; whenFalse: string }
export type ConditionalSplit = { kind: 'none' } | { kind: 'invalid' } | { kind: 'conditional'; parts: ConditionalParts };

const MAX_CONDITION_VALUE = 1_000_000_000;

function stripWholeParentheses(source: string): string {
  let result = source.trim();
  for (;;) {
    if (!result.startsWith('(')) return result;
    let depth = 0;
    let close = -1;
    let label = false;
    for (let index = 0; index < result.length; index += 1) {
      const char = result[index]!;
      if (char === '[') label = true;
      else if (char === ']') label = false;
      else if (!label && char === '(') depth += 1;
      else if (!label && char === ')') {
        depth -= 1;
        if (depth === 0) { close = index; break; }
      }
    }
    if (close !== result.length - 1) return result;
    result = result.slice(1, -1).trim();
  }
}

export function splitConditionalDiceFormula(source: string): ConditionalSplit {
  const text = stripWholeParentheses(source);
  let depth = 0;
  let question = -1;
  let pending = 0;
  let colon = -1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === '[' || char === '{') {
      const close = text.indexOf(char === '[' ? ']' : '}', index + 1);
      if (close < 0) return { kind: 'invalid' };
      index = close;
      continue;
    }
    if (char === '(') { depth += 1; continue; }
    if (char === ')') { depth -= 1; if (depth < 0) return { kind: 'invalid' }; continue; }
    if (depth !== 0) continue;
    if (char === '?') { if (question < 0) question = index; pending += 1; }
    else if (char === ':' && pending > 0) {
      pending -= 1;
      if (pending === 0) { colon = index; break; }
    }
  }
  if (question < 0) return { kind: 'none' };
  if (depth !== 0 || colon < 0 || pending !== 0) return { kind: 'invalid' };
  const condition = text.slice(0, question).trim();
  const whenTrue = text.slice(question + 1, colon).trim();
  const whenFalse = text.slice(colon + 1).trim();
  return condition && whenTrue && whenFalse
    ? { kind: 'conditional', parts: { condition, whenTrue, whenFalse } }
    : { kind: 'invalid' };
}

export function evaluateDiceFormulaCondition(source: string): boolean | null {
  const tokens: Token[] = [];
  const pattern = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|(true|false)\b|([A-Za-z_][A-Za-z0-9_]*)|(>=|<=|==|!=|&&|\|\||[,()+\-*/%<>!]))/gyi;
  let offset = 0;
  while (offset < source.length) {
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    if (!match || match.index !== offset) return null;
    if (match[1] !== undefined) tokens.push({ type: 'number', value: Number(match[1]) });
    else if (match[2] !== undefined) tokens.push({ type: 'boolean', value: match[2].toLowerCase() === 'true' });
    else if (match[3] !== undefined) tokens.push({ type: 'name', value: match[3] });
    else if (match[4] !== undefined) tokens.push({ type: 'operator', value: match[4] });
    offset = pattern.lastIndex;
    if (tokens.length > 5000) return null;
  }
  tokens.push({ type: 'end', value: '' });
  let cursor = 0;
  const peek = (): Token => tokens[cursor] ?? { type: 'end', value: '' };
  const take = (): Token => tokens[cursor++] ?? { type: 'end', value: '' };
  const op = (): string => peek().type === 'operator' ? String(peek().value) : '';
  const consume = (wanted: string): boolean => { if (op() !== wanted) return false; take(); return true; };
  const bound = (value: number): number | null => Number.isFinite(value) && Math.abs(value) <= MAX_CONDITION_VALUE ? value : null;
  const truth = (value: Atom): boolean => typeof value === 'boolean' ? value : value !== 0;

  const primary = (): Atom | null => {
    const token = take();
    if (token.type === 'number') return bound(Number(token.value));
    if (token.type === 'boolean') return Boolean(token.value);
    if (token.type === 'name') {
      const name = String(token.value).toLowerCase();
      if (!['floor', 'ceil', 'round', 'abs', 'min', 'max'].includes(name) || !consume('(')) return null;
      const args: Atom[] = [];
      if (op() !== ')') {
        for (;;) {
          const argument = logicalOr();
          if (argument === null) return null;
          args.push(argument);
          if (!consume(',')) break;
        }
      }
      if (!consume(')') || args.length === 0 || args.some((argument) => typeof argument !== 'number')) return null;
      const numbers = args as number[];
      if (name !== 'min' && name !== 'max' && numbers.length !== 1) return null;
      const result = name === 'floor' ? Math.floor(numbers[0]!)
        : name === 'ceil' ? Math.ceil(numbers[0]!)
          : name === 'round' ? Math.round(numbers[0]!)
            : name === 'abs' ? Math.abs(numbers[0]!)
              : name === 'min' ? Math.min(...numbers) : Math.max(...numbers);
      return bound(result);
    }
    if (token.type === 'operator' && token.value === '(') {
      const value = logicalOr();
      return value !== null && consume(')') ? value : null;
    }
    return null;
  };
  const unary = (): Atom | null => {
    const operator = op();
    if (operator === '+' || operator === '-' || operator === '!') {
      take();
      const value = unary();
      if (value === null) return null;
      if (operator === '!') return !truth(value);
      if (typeof value !== 'number') return null;
      return bound(operator === '-' ? -value : value);
    }
    return primary();
  };
  const product = (): Atom | null => {
    let value = unary();
    while (value !== null && ['*', '/', '%'].includes(op())) {
      const operator = String(take().value);
      const right = unary();
      if (typeof value !== 'number' || typeof right !== 'number' || ((operator === '/' || operator === '%') && right === 0)) return null;
      value = bound(operator === '*' ? value * right : operator === '/' ? value / right : value % right);
    }
    return value;
  };
  const sum = (): Atom | null => {
    let value = product();
    while (value !== null && (op() === '+' || op() === '-')) {
      const operator = String(take().value);
      const right = product();
      if (typeof value !== 'number' || typeof right !== 'number') return null;
      value = bound(operator === '+' ? value + right : value - right);
    }
    return value;
  };
  const compare = (): Atom | null => {
    let value = sum();
    while (value !== null && ['>', '>=', '<', '<='].includes(op())) {
      const operator = String(take().value);
      const right = sum();
      if (typeof value !== 'number' || typeof right !== 'number') return null;
      value = operator === '>' ? value > right : operator === '>=' ? value >= right : operator === '<' ? value < right : value <= right;
    }
    return value;
  };
  const equal = (): Atom | null => {
    let value = compare();
    while (value !== null && (op() === '==' || op() === '!=')) {
      const operator = String(take().value);
      const right = compare();
      if (right === null || typeof value !== typeof right) return null;
      value = operator === '==' ? value === right : value !== right;
    }
    return value;
  };
  const and = (): Atom | null => {
    let value = equal();
    while (value !== null && consume('&&')) { const right = equal(); if (right === null) return null; value = truth(value) && truth(right); }
    return value;
  };
  const logicalOr = (): Atom | null => {
    let value = and();
    while (value !== null && consume('||')) { const right = and(); if (right === null) return null; value = truth(value) || truth(right); }
    return value;
  };

  if (!source.trim()) return null;
  const result = logicalOr();
  return result !== null && peek().type === 'end' ? truth(result) : null;
}

export function resolveConditionalDiceFormula(source: string, depth = 0): string | null {
  if (depth > 16) return null;
  const split = splitConditionalDiceFormula(source);
  if (split.kind === 'none') return source.trim();
  if (split.kind === 'invalid') return null;
  const condition = evaluateDiceFormulaCondition(split.parts.condition);
  if (condition === null) return null;
  return resolveConditionalDiceFormula(condition ? split.parts.whenTrue : split.parts.whenFalse, depth + 1);
}

export function validateConditionalDiceFormula(source: string, validateBranch: (branch: string) => boolean, depth = 0): boolean {
  if (depth > 16) return false;
  const split = splitConditionalDiceFormula(source);
  if (split.kind === 'none') return validateBranch(source.trim());
  if (split.kind === 'invalid' || evaluateDiceFormulaCondition(split.parts.condition) === null) return false;
  return validateConditionalDiceFormula(split.parts.whenTrue, validateBranch, depth + 1)
    && validateConditionalDiceFormula(split.parts.whenFalse, validateBranch, depth + 1);
}
