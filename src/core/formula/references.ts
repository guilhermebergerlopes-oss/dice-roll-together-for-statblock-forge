export type ForgeReferenceValue = number | boolean | null | undefined;
export type ForgeReferenceResolver = (path: string) => ForgeReferenceValue;

export interface FormulaReferenceResult {
  ok: true;
  formula: string;
  references: string[];
}
export interface FormulaReferenceError {
  ok: false;
  field: string;
  reason: 'missing' | 'not-integer';
}
export type FormulaReferenceResolution = FormulaReferenceResult | FormulaReferenceError;

const EXPLICIT_AT = /^@([A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?(?:\.[A-Za-z0-9_]+)*)/;
const BRACED_PATH = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const BARE_RESERVED = new Set(['d', 'kh', 'kl', 'dh', 'dl', 'k', 'h', 'l', 'r', 'ro', 'rr', 'x', 'xo', 'cs', 'cf', 'adv', 'dis', 'true', 'false']);

/**
 * Resolves the same Dice Field reference forms used by Forge: `{path}`, `@path`,
 * and bare declared Field keys. Labels in square brackets remain untouched.
 * Number/Rating formulas must be resolved by the adapter before calling this helper.
 */
export function resolveForgeReferences(
  source: string,
  resolve: ForgeReferenceResolver,
  declaredFieldKeys: readonly string[] = [],
  wrapValues = false,
): FormulaReferenceResolution {
  const keys = [...new Set(declaredFieldKeys)]
    .filter((key) => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key) && !BARE_RESERVED.has(key.toLowerCase()))
    .sort((a, b) => b.length - a.length);
  const used: string[] = [];
  let result = '';
  let cursor = 0;

  const append = (path: string): FormulaReferenceError | null => {
    used.push(path);
    const value = resolve(path);
    if (value === null || value === undefined) return { ok: false, field: path, reason: 'missing' };
    const numeric = typeof value === 'boolean' ? (value ? 1 : 0) : value;
    if (!Number.isSafeInteger(numeric)) return { ok: false, field: path, reason: 'not-integer' };
    result += wrapValues ? `(${numeric})` : String(numeric);
    return null;
  };

  while (cursor < source.length) {
    const character = source[cursor] ?? '';
    if (character === '[') {
      const close = source.indexOf(']', cursor);
      const end = close < 0 ? source.length : close + 1;
      result += source.slice(cursor, end);
      cursor = end;
      continue;
    }

    if (character === '{') {
      const close = source.indexOf('}', cursor + 1);
      if (close >= 0) {
        const path = source.slice(cursor + 1, close);
        if (BRACED_PATH.test(path)) {
          const error = append(path);
          if (error) return error;
          cursor = close + 1;
          continue;
        }
      }
      result += character;
      cursor += 1;
      continue;
    }

    if (character === '@') {
      const match = EXPLICIT_AT.exec(source.slice(cursor));
      if (match?.[1]) {
        let path = match[1];
        let consumed = match[0].length;
        // Preserve Forge's convenient @fieldd6 spelling when the declared key ends before d.
        if (resolve(path) === undefined) {
          const split = path.match(/^(.+?)(d(?:\d|%|f).*)$/i);
          if (split && resolve(split[1]!) !== undefined) {
            path = split[1]!;
            consumed = 1 + path.length;
          }
        }
        const error = append(path);
        if (error) return error;
        cursor += consumed;
        continue;
      }
    }

    const previous = cursor > 0 ? source[cursor - 1] ?? '' : '';
    if ((/[A-Za-z_]/.test(character)) && (cursor === 0 || !/[A-Za-z0-9_.-]/.test(previous))) {
      let matched = '';
      for (const key of keys) {
        if (!source.startsWith(key, cursor)) continue;
        const after = source[cursor + key.length] ?? '';
        if (/[A-Za-z0-9_-]/.test(after) || after === '(') continue;
        matched = key;
        break;
      }
      if (matched) {
        let path = matched;
        let end = cursor + matched.length;
        while (source[end] === '.') {
          const segment = /^[A-Za-z0-9_]+/.exec(source.slice(end + 1));
          if (!segment) break;
          path += `.${segment[0]}`;
          end += segment[0].length + 1;
        }
        const error = append(path);
        if (error) return error;
        cursor = end;
        continue;
      }
    }

    result += character;
    cursor += 1;
  }

  // Forge permits whitespace between a calculated count and its die marker.
  result = result.replace(/([0-9)])\s+(?=[dD](?:\d|%|[fF]))/g, '$1');
  return { ok: true, formula: result, references: used };
}
