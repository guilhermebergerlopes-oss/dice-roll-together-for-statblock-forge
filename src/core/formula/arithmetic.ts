/** Small, bounded arithmetic evaluator. It intentionally does not use eval or Function. */
export function evaluateIntegerArithmetic(source: string, maximum = 1_000_000_000): number | null {
  const clean = source.replace(/[\s\r\n]+/g, '');
  if (!clean || clean.length > 120) return null;
  const tokens = clean.match(/\d+(?:\.\d+)?|[()+*/%\-]/g) ?? [];
  if (tokens.join('') !== clean) return null;
  let cursor = 0;
  const primary = (): number | null => {
    const token = tokens[cursor];
    if (token === '+' || token === '-') {
      cursor += 1;
      const next = primary();
      return next === null ? null : token === '-' ? -next : next;
    }
    if (token === '(') {
      cursor += 1;
      const value = expression();
      if (tokens[cursor] !== ')') return null;
      cursor += 1;
      return value;
    }
    if (!token || !/^\d+(?:\.\d+)?$/.test(token)) return null;
    cursor += 1;
    const value = Number(token);
    return Number.isFinite(value) ? value : null;
  };
  const product = (): number | null => {
    let value = primary();
    while (value !== null && ['*', '/', '%'].includes(tokens[cursor] ?? '')) {
      const operator = tokens[cursor++];
      const right = primary();
      if (right === null || ((operator === '/' || operator === '%') && right === 0)) return null;
      value = operator === '*' ? value * right : operator === '/' ? value / right : value % right;
      if (!Number.isFinite(value) || Math.abs(value) > maximum) return null;
    }
    return value;
  };
  const expression = (): number | null => {
    let value = product();
    while (value !== null && ['+', '-'].includes(tokens[cursor] ?? '')) {
      const operator = tokens[cursor++];
      const right = product();
      if (right === null) return null;
      value = operator === '+' ? value + right : value - right;
      if (!Number.isFinite(value) || Math.abs(value) > maximum) return null;
    }
    return value;
  };
  const result = expression();
  return cursor === tokens.length && result !== null && Number.isSafeInteger(result) && Math.abs(result) <= maximum
    ? result : null;
}

export function normalizeDynamicDiceExpressions(source: string): string | null {
  let text = source.replace(/[\r\n]+/g, ' ');

  // Resolve arithmetic inside dice modifiers (kh(...), r>=(...), cs>=(...), etc.).
  const modifierNames = ['kh', 'kl', 'dh', 'dl', 'ro', 'rr', 'xo', 'cs', 'cf', 'k', 'h', 'l', 'r', 'x'] as const;
  let output = '';
  let cursor = 0;
  while (cursor < text.length) {
    const modifier = modifierNames.find((name) => text.slice(cursor, cursor + name.length).toLowerCase() === name
      && (cursor === 0 || !/[A-Za-z]/.test(text[cursor - 1] ?? '')));
    if (!modifier) {
      output += text[cursor++];
      continue;
    }
    let open = cursor + modifier.length;
    while (/[ \t]/.test(text[open] ?? '')) open += 1;
    const comparator = /^(?:>=|<=|>|<|=)/.exec(text.slice(open))?.[0] ?? '';
    if (comparator) {
      open += comparator.length;
      while (/[ \t]/.test(text[open] ?? '')) open += 1;
    }
    if (text[open] !== '(') {
      output += text.slice(cursor, open);
      cursor = open;
      continue;
    }
    const close = findMatchingParen(text, open);
    if (close < 0) return null;
    const value = evaluateIntegerArithmetic(text.slice(open + 1, close));
    if (value === null || value < 0 || value > 999) return null;
    output += `${modifier}${comparator}${value}`;
    cursor = close + 1;
  }
  text = output;

  // Resolve a calculated dice count: (3 + 2)d6 -> 5d6. Ordinary parentheses remain untouched.
  output = '';
  cursor = 0;
  while (cursor < text.length) {
    if (text[cursor] !== '(') {
      output += text[cursor++];
      continue;
    }
    const close = findMatchingParen(text, cursor);
    if (close < 0) {
      output += text[cursor++];
      continue;
    }
    let after = close + 1;
    while (/[ \t]/.test(text[after] ?? '')) after += 1;
    if (!/[dD]/.test(text[after] ?? '')) {
      output += text.slice(cursor, close + 1);
      cursor = close + 1;
      continue;
    }
    const count = evaluateIntegerArithmetic(text.slice(cursor + 1, close), 999);
    if (count === null || count < 0) return null;
    output += String(count);
    cursor = close + 1;
  }
  return output;
}

function findMatchingParen(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '(') depth += 1;
    else if (source[index] === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}
