import { splitWrittenAdvantage } from './parser.ts';

export type RequestedAdvantage = 'advantage' | 'disadvantage';

/**
 * Applies an advantage/disadvantage request made by the player UI to a GM-owned
 * formula. Opposing written and requested sides cancel, matching Forge's
 * native `combineWrittenAdvantage` behavior.
 */
export function applyRequestedAdvantage(
  formula: string,
  requested: RequestedAdvantage | null | undefined,
): string {
  const parsed = splitWrittenAdvantage(formula.trim());
  const written = parsed.requestedAdvantage;
  const side = written && requested
    ? (written === requested ? written : null)
    : (requested ?? written);
  const suffix = side === 'advantage' ? ' adv' : side === 'disadvantage' ? ' dis' : '';
  return `${parsed.formula.trimEnd()}${suffix}`;
}

export function isRequestedAdvantage(value: unknown): value is RequestedAdvantage {
  return value === 'advantage' || value === 'disadvantage';
}
