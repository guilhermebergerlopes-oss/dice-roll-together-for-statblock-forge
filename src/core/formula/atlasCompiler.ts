import type { ForgeTemplateDiceSetContract } from '../../integration/statblock-forge/templateContracts.ts';
import { parseForgeDiceFormula } from './parser.ts';
import { completeForgeFormulaWithDiceSet } from './roller.ts';

export interface AtlasFormulaCompilation {
  /** Canonical dice notation sent to the Atlas DiceTool. */
  formula: string;
  /** Set-specific rule selected by a trailing `adv` / `dis` marker. */
  requestedAdvantage: 'advantage' | 'disadvantage' | null;
}

function advantageSuffix(value: AtlasFormulaCompilation['requestedAdvantage']): string {
  return value === 'advantage' ? ' adv' : value === 'disadvantage' ? ' dis' : '';
}

/**
 * Compile a resolved Forge Dice Field formula to the canonical dice notation
 * accepted by the Atlas DiceTool.
 *
 * This deliberately does not attempt to evaluate character Fields here. The
 * Forge API resolves Number/Rating formulas, Checkboxes, Counters, Selection
 * and Table references on the character side; the GM host then substitutes
 * only the exact, declared integer reference snapshot into its GM-owned
 * Template formula. At this stage all Field references must already be gone.
 *
 * The remaining Forge Dice Field sugar that needs lowering is arithmetic in a
 * dice count or dice modifier, e.g. `(3 + 2)d6kh(2 - 1)`. The shared bounded
 * Forge parser folds those constant expressions to `5d6kh1`, normalizes
 * Unicode operators/spacing, and validates the complete expression before it
 * reaches Atlas. Written advantage/disadvantage is retained because Atlas
 * uses that marker together with the GM's Dice Set profile.
 *
 * Invalid or unsupported expressions are rejected. There is intentionally no
 * second-roll fallback after Atlas has attempted an expression.
 */
export function compileForgeFormulaForAtlas(
  source: string,
  diceSet?: ForgeTemplateDiceSetContract,
): AtlasFormulaCompilation {
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) throw new Error(`The Forge formula cannot be compiled for Atlas: ${parsed.message}`);

  const withSet = diceSet
    ? completeForgeFormulaWithDiceSet(source, diceSet)
    : `${parsed.source}${advantageSuffix(parsed.requestedAdvantage)}`;
  const normalized = parseForgeDiceFormula(withSet);
  if (!normalized.ok) throw new Error(`The normalized Atlas formula is invalid: ${normalized.message}`);
  if (normalized.requestedAdvantage !== parsed.requestedAdvantage) {
    throw new Error('The Atlas formula compiler could not preserve the requested advantage rule.');
  }

  return {
    formula: `${normalized.source}${advantageSuffix(normalized.requestedAdvantage)}`,
    requestedAdvantage: parsed.requestedAdvantage,
  };
}
