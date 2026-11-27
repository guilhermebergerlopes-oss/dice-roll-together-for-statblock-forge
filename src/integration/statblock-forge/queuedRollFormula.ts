/** Minimal trusted Dice Set shape required to prepend its default dice. */
export interface QueuedRollDiceSetDefaults {
  dice: Array<{ count: number; sides: number }>;
}

/**
 * Adds the GM Template's default dice to a queued-modifier expression.
 * The player sends only the modifier/body; default dice always come from the
 * host's fingerprint-matched Template contract.
 */
export function prependTemplateDefaultDiceToQueuedFormula(
  source: string,
  diceSet: QueuedRollDiceSetDefaults,
): string {
  const formula = typeof source === 'string' ? source.trim() : '';
  if (!formula || !Array.isArray(diceSet?.dice) || diceSet.dice.length === 0) {
    throw new Error('The GM-selected Template Dice Set does not define default dice for this queued roll.');
  }
  const defaultDice = diceSet.dice.map((group) => {
    if (!Number.isSafeInteger(group.count) || group.count < 1 || !Number.isSafeInteger(group.sides) || group.sides < 2) {
      throw new Error('The GM-selected Template Dice Set contains an invalid default dice group.');
    }
    return `${group.count}d${group.sides}`;
  }).join('+');
  const modifierExpression = /^[+-]/.test(formula) ? formula : `+${formula}`;
  return `${defaultDice}${modifierExpression}`;
}
