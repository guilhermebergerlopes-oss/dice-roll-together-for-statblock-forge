import type { ManualAdvantage } from './dicePool.ts';
import type { ForgeTemplateDiceSetContract } from '../../integration/statblock-forge/templateContracts.ts';

export interface ManualAdvantageSupport {
  advantage: boolean;
  disadvantage: boolean;
}

export type ManualAdvantageSelection = 'none' | ManualAdvantage;

export function getManualAdvantageSupport(
  diceSet?: Pick<ForgeTemplateDiceSetContract, 'advantage' | 'disadvantage'> | null,
): ManualAdvantageSupport {
  return {
    advantage: Boolean(diceSet?.advantage),
    disadvantage: Boolean(diceSet?.disadvantage),
  };
}

export function normalizeManualAdvantageSelection(
  selection: ManualAdvantageSelection,
  support: ManualAdvantageSupport,
): ManualAdvantageSelection {
  return selection !== 'none' && support[selection] ? selection : 'none';
}
