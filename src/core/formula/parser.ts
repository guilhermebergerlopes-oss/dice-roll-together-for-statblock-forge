import { evaluateIntegerArithmetic, normalizeDynamicDiceExpressions } from './arithmetic.ts';
import type {
  Comparison, ComparisonOperator, ConstantTerm, DiceExplosion, DiceKeepDrop, DiceReroll,
  DiceTally, DiceTerm, FormulaError, FormulaNode, FormulaParseResult, FormulaTerm,
  ParsedDiceFormula,
} from './types.ts';
import { FORGE_FORMULA_LIMITS } from './types.ts';

const LABEL_PATTERN = /^[\p{L}\p{N} '\-]{1,24}/u;
const COMPARATORS: ComparisonOperator[] = ['>=', '<=', '>', '<', '='];

/** Text normalization performed by the Forge Dice Field editor before parsing. */
export function normalizeForgeDiceText(source: string): string {
  return source
    .replace(/[\u2212\u2013]/g, '-')
    .replace(/×/g, '*')
    .replace(/\+[ \t]*-/g, '-')
    .replace(/([0-9)])\s+(?=[dD]\s*(?:\d|%|[fF]))/g, '$1')
    .replace(/([dD])\s+(?=\d|%|[fF])/g, '$1');
}

export function splitWrittenAdvantage(source: string): {
  formula: string;
  requestedAdvantage: 'advantage' | 'disadvantage' | null;
} {
  const match = /(?:^|[ \t]+)(adv|dis)[ \t]*$/i.exec(source);
  if (!match) return { formula: source, requestedAdvantage: null };
  return {
    formula: source.slice(0, match.index).trimEnd(),
    requestedAdvantage: match[1]!.toLowerCase() === 'adv' ? 'advantage' : 'disadvantage',
  };
}

class Reader {
  private cursor = 0;
  private depth = 0;
  private readonly text: string;
  readonly terms: FormulaTerm[] = [];
  constructor(text: string) { this.text = text; }

  read(): FormulaNode {
    this.skipWhitespace();
    const result = this.expression();
    this.skipWhitespace();
    if (this.cursor !== this.text.length) throw new ParseFailure('syntax');
    return result;
  }

  private expression(): FormulaNode {
    let node: FormulaNode;
    const sign = this.take('+', '-');
    if (sign) this.skipWhitespace();
    const first = this.product();
    node = sign === '-' ? { kind: 'negate', operand: first } : first;
    for (let op = this.take('+', '-'); op; op = this.take('+', '-')) {
      this.skipWhitespace();
      node = { kind: 'operation', operator: op, left: node, right: this.product() };
    }
    return node;
  }

  private product(): FormulaNode {
    let node = this.factor();
    for (let op = this.take('*', '/'); op; op = this.take('*', '/')) {
      this.skipWhitespace();
      const right = this.factor();
      if (op === '/' && right.kind === 'term' && right.term.kind === 'constant' && right.term.value === 0) {
        throw new ParseFailure('syntax');
      }
      node = { kind: 'operation', operator: op, left: node, right };
    }
    return node;
  }

  private factor(): FormulaNode {
    if (this.text[this.cursor] === '(') {
      const counted = this.readCountedDice();
      if (counted) return counted;
      this.cursor += 1;
      if (++this.depth > FORGE_FORMULA_LIMITS.depth) throw new ParseFailure('depth');
      this.skipWhitespace();
      const inner = this.expression();
      this.skipWhitespace();
      if (this.text[this.cursor] !== ')') throw new ParseFailure('syntax');
      this.cursor += 1;
      this.depth -= 1;
      this.skipWhitespace();
      return inner;
    }
    const term = this.readTerm();
    this.terms.push(term);
    this.skipWhitespace();
    return { kind: 'term', term };
  }

  private readCountedDice(): FormulaNode | null {
    const start = this.cursor;
    let nesting = 0;
    let close = -1;
    for (let index = start; index < this.text.length; index += 1) {
      if (this.text[index] === '(') nesting += 1;
      else if (this.text[index] === ')') {
        nesting -= 1;
        if (nesting === 0) { close = index; break; }
      }
    }
    if (close < 0) return null;
    let diceStart = close + 1;
    while (/[ \t]/.test(this.text[diceStart] ?? '')) diceStart += 1;
    if (!/[dD]/.test(this.text[diceStart] ?? '')) return null;
    const countText = this.text.slice(start + 1, close);
    const count = evaluateIntegerArithmetic(countText, 999);
    if (count === null || count < 0 || count > 999) throw new ParseFailure('dice');
    this.cursor = diceStart;
    const term = this.readTerm(count);
    if (term.kind !== 'dice') throw new ParseFailure('syntax');
    this.terms.push(term);
    this.skipWhitespace();
    return { kind: 'term', term };
  }

  private readTerm(forcedCount?: number): FormulaTerm {
    const rest = this.text.slice(this.cursor);
    const diceMatch = /^(\d{0,3})[dD](?:(\d{1,4})|(%)|([fF]))/.exec(rest);
    if (diceMatch) {
      this.cursor += diceMatch[0].length;
      const fate = Boolean(diceMatch[4]);
      const faces = fate ? 1 : diceMatch[3] ? 100 : Number(diceMatch[2]);
      const count = forcedCount ?? Number(diceMatch[1] || '1');
      const term: DiceTerm = { kind: 'dice', count, faces, ...(fate ? { fate: true as const } : {}) };

      const reroll = this.match(/^r([or]?)(?:(<=|>=|<|>)?(\d{1,4}))?/);
      if (reroll) {
        const kind = reroll[1] ?? '';
        term.reroll = {
          when: { operator: (reroll[2] ?? '=') as ComparisonOperator, value: reroll[3] === undefined ? 1 : Number(reroll[3]) },
          limit: kind === 'r' ? FORGE_FORMULA_LIMITS.explosionsPerDie : 1,
        };
      }

      const bang = this.match(/^!{1,2}(i|\d{1,2})?/);
      const explode = bang ?? this.match(/^x(o?)(?:(>=|>)(\d{1,4}))?/);
      if (explode) {
        if (explode[0].startsWith('!')) {
          const limitToken = explode[1];
          term.explode = {
            when: { operator: '>=', value: faces },
            limit: limitToken === 'i' ? FORGE_FORMULA_LIMITS.explosionsPerDie : Number(limitToken ?? '1'),
          };
        } else {
          const once = explode[1] === 'o';
          const operator = (explode[2] ?? '>=') as ComparisonOperator;
          const target = explode[3] === undefined ? faces : Number(explode[3]) + (operator === '>' ? 1 : 0);
          term.explode = { when: { operator: '>=', value: target }, limit: once ? 1 : FORGE_FORMULA_LIMITS.explosionsPerDie };
        }
      }

      const keep = this.match(/^([kd])([hl]?)(\d{1,3})?/);
      if (keep) {
        const isKeep = keep[1] === 'k';
        const direction = keep[2] ?? '';
        term.keep = {
          mode: isKeep ? 'keep' : 'drop',
          end: direction === 'h' || (direction === '' && isKeep) ? 'highest' : 'lowest',
          count: Number(keep[3] ?? '1'),
        };
      }

      const tally = this.match(/^(?:c([sf])(>=|<=|>|<|=)|(>=|<=))(\d{1,4})/);
      if (tally) {
        const letter = tally[1];
        const bare = tally[3];
        term.tally = {
          counts: letter === 'f' || bare === '<=' ? 'failures' : 'successes',
          when: { operator: (tally[2] ?? bare) as ComparisonOperator, value: Number(tally[4]) },
        };
      }

      const label = this.match(/^\[([\p{L}\p{N} '\-]{1,24})\]/u);
      if (label) term.label = label[1];
      return term;
    }

    if (forcedCount !== undefined) throw new ParseFailure('syntax');
    const constantMatch = /^(\d{1,4})/.exec(rest);
    if (!constantMatch) throw new ParseFailure('syntax');
    this.cursor += constantMatch[0].length;
    const term: ConstantTerm = { kind: 'constant', value: Number(constantMatch[1]) };
    const label = this.match(/^\[([\p{L}\p{N} '\-]{1,24})\]/u);
    if (label) term.label = label[1];
    return term;
  }

  private match(pattern: RegExp): RegExpExecArray | null {
    const found = pattern.exec(this.text.slice(this.cursor));
    if (found) this.cursor += found[0].length;
    return found;
  }

  private take<A extends string>(...characters: A[]): A | null {
    const found = characters.find((character) => this.text[this.cursor] === character);
    if (!found) return null;
    this.cursor += 1;
    return found;
  }

  private skipWhitespace(): void {
    while (/[ \t\r\n]/.test(this.text[this.cursor] ?? '')) this.cursor += 1;
  }
}

class ParseFailure extends Error {
  readonly code: FormulaError['code'];
  constructor(code: FormulaError['code']) { super(code); this.code = code; }
}

function flattenTerms(node: FormulaNode): FormulaTerm[] {
  if (node.kind === 'term') return [node.term];
  if (node.kind === 'negate') return flattenTerms(node.operand);
  return [...flattenTerms(node.left), ...flattenTerms(node.right)];
}

function isLinear(node: FormulaNode): boolean {
  if (node.kind === 'term') return !(node.term.kind === 'dice' && node.term.tally);
  if (node.kind === 'negate') return isLinear(node.operand);
  return (node.operator === '+' || node.operator === '-') && isLinear(node.left) && isLinear(node.right);
}

function maxMagnitude(node: FormulaNode): number {
  if (node.kind === 'term') {
    const term = node.term;
    if (term.kind === 'constant') return term.value;
    const perDie = term.fate ? 1 : term.tally ? 1 : term.faces;
    return term.count * perDie * (1 + FORGE_FORMULA_LIMITS.explosionsPerDie);
  }
  if (node.kind === 'negate') return maxMagnitude(node.operand);
  const left = maxMagnitude(node.left);
  const right = maxMagnitude(node.right);
  switch (node.operator) {
    case '+': case '-': return left + right;
    case '*': return left * right;
    case '/': return left * Math.max(1, right);
  }
}

function meetsComparison(face: number, condition: Comparison): boolean {
  switch (condition.operator) {
    case '=': return face === condition.value;
    case '<': return face < condition.value;
    case '<=': return face <= condition.value;
    case '>': return face > condition.value;
    case '>=': return face >= condition.value;
  }
}

function validateTerms(terms: readonly FormulaTerm[]): FormulaError | null {
  if (terms.length > FORGE_FORMULA_LIMITS.terms) return fail('terms');
  const dice = terms.filter((term): term is DiceTerm => term.kind === 'dice');
  if (dice.reduce((sum, term) => sum + term.count, 0) > FORGE_FORMULA_LIMITS.dice) return fail('dice');
  for (const term of dice) {
    if (term.count > 999 || term.count < 0) return fail('dice');
    if (!term.fate && (term.faces < 2 || term.faces > FORGE_FORMULA_LIMITS.faces)) return fail('faces');
    if (term.fate && (term.explode || term.reroll)) return fail('modifier');
    if (term.explode) {
      const threshold = term.explode.when.value;
      const explodingFaces = term.faces - threshold + 1;
      if (term.fate || explodingFaces >= term.faces) return fail('modifier');
    }
    if (term.reroll) {
      const possibleFaces = term.fate ? [-1, 0, 1] : Array.from({ length: term.faces }, (_, index) => index + 1);
      if (possibleFaces.every((face) => meetsComparison(face, term.reroll!.when))) return fail('modifier');
    }
    if (term.keep && (term.keep.count < 1 || term.keep.count > term.count)) return fail('modifier');
    if (term.explode && (term.explode.limit < 1 || term.explode.limit > FORGE_FORMULA_LIMITS.explosionsPerDie)) return fail('modifier');
  }
  return null;
}

function fail(code: FormulaError['code']): FormulaError {
  const messages: Record<FormulaError['code'], string> = {
    syntax: 'Invalid dice formula syntax.', length: 'Formula exceeds the allowed character limit.',
    terms: 'Formula contains too many terms.', dice: 'Formula contains too many dice.',
    faces: 'Die faces are outside the supported range.', depth: 'Formula nesting is too deep.',
    modifier: 'A dice modifier is invalid for this term.', total: 'Formula can exceed the maximum supported total.',
  };
  return { ok: false, code, message: messages[code] };
}

function parseFormulaText(formula: string, requestedAdvantage: ParsedDiceFormula['requestedAdvantage']): FormulaParseResult {
  if (formula.length > FORGE_FORMULA_LIMITS.characters) return fail('length');
  try {
    const reader = new Reader(formula);
    const expression = reader.read();
    const terms = flattenTerms(expression);
    const issue = validateTerms(terms);
    if (issue) return issue;
    if (maxMagnitude(expression) > FORGE_FORMULA_LIMITS.total) return fail('total');
    const result: ParsedDiceFormula = {
      ok: true,
      source: formula,
      expression,
      terms,
      linear: isLinear(expression),
      requestedAdvantage,
    };
    return result;
  } catch (error) {
    return error instanceof ParseFailure ? fail(error.code) : fail('syntax');
  }
}

/** Raw bounded grammar used by Forge Rest Formula after its own reference filling. */
export function parseForgeRawFormula(source: string): FormulaParseResult {
  if (typeof source !== 'string' || !source.trim()) return fail('syntax');
  return parseFormulaText(source.trim(), null);
}

/** Dice Field parser behavior: editor text normalization, written side request and dynamic expressions. */
export function parseForgeDiceFormula(source: string): FormulaParseResult {
  if (typeof source !== 'string' || !source.trim()) return fail('syntax');
  const normalizedText = normalizeForgeDiceText(source.trim());
  const written = splitWrittenAdvantage(normalizedText);
  const normalized = normalizeDynamicDiceExpressions(written.formula);
  if (normalized === null) return fail('modifier');
  return parseFormulaText(normalized.trim(), written.requestedAdvantage);
}

/** Parse resolved Dice Field notation; a Dice Field must contain at least one die. */
export function parseResolvedForgeDiceFieldFormula(source: string): FormulaParseResult {
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) return parsed;
  return parsed.terms.some((term) => term.kind === 'dice') ? parsed : fail('syntax');
}
