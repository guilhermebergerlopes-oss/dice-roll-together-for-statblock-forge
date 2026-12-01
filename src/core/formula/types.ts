export type ComparisonOperator = '=' | '<' | '<=' | '>' | '>=';

export interface Comparison {
  operator: ComparisonOperator;
  value: number;
}

export interface DiceReroll {
  when: Comparison;
  /** Maximum rerolls for each die. Forge's repeat form is bounded. */
  limit: number;
}

export interface DiceExplosion {
  when: Comparison;
  limit: number;
}

export interface DiceKeepDrop {
  mode: 'keep' | 'drop';
  end: 'highest' | 'lowest';
  count: number;
  /** Set Dice keep chains as a single unit (used by d20 advantage). */
  chains?: true;
}

export interface DiceTally {
  counts: 'successes' | 'failures';
  when: Comparison;
}

export interface ConstantTerm {
  kind: 'constant';
  value: number;
  label?: string;
}

export interface DiceTerm {
  kind: 'dice';
  count: number;
  faces: number;
  fate?: true;
  reroll?: DiceReroll;
  explode?: DiceExplosion;
  keep?: DiceKeepDrop;
  tally?: DiceTally;
  label?: string;
  /** Set Dice may mark a bonus/penalty die for display and critical evaluation. */
  advantage?: true;
  /** A d100 bonus die shares the units digit of the first die. */
  sharedUnits?: true;
  name?: string;
  colour?: string;
}

export type FormulaTerm = ConstantTerm | DiceTerm;

export type FormulaNode =
  | { kind: 'term'; term: FormulaTerm }
  | { kind: 'negate'; operand: FormulaNode }
  | { kind: 'operation'; operator: '+' | '-' | '*' | '/'; left: FormulaNode; right: FormulaNode };

export interface ParsedDiceFormula {
  ok: true;
  source: string;
  expression: FormulaNode;
  terms: FormulaTerm[];
  linear: boolean;
  requestedAdvantage: 'advantage' | 'disadvantage' | null;
}

export type FormulaErrorCode = 'syntax' | 'length' | 'terms' | 'dice' | 'faces' | 'depth' | 'modifier' | 'total';
export interface FormulaError {
  ok: false;
  code: FormulaErrorCode;
  message: string;
}

export type FormulaParseResult = ParsedDiceFormula | FormulaError;

export interface RolledDie {
  die: string;
  value: number;
  max: number;
  min?: number;
  rerolled?: true;
  exploded?: true;
  dropped?: true;
  success?: true;
  failure?: true;
  label?: string;
  negative?: true;
  advantage?: true;
  sharedUnits?: true;
  name?: string;
  colour?: string;
}

export interface PostRollDieTrace {
  dieIndex: number;
  outcome: string;
  reason: string;
  groupIndex?: number;
  consumed: boolean;
  baseOutcome?: 'critical-success' | 'critical-failure' | 'success' | 'failure';
  classificationPriority?: number;
  classificationProtected?: boolean;
}

export interface PostRollRuleResult {
  id: string;
  type: string;
  groupId?: string;
  groupName?: string;
  scopeDiceIndices?: number[];
  successes: number;
  detail: string;
  consumedDice?: number;
  inputDice?: number;
  remainingDice?: number;
  selectedDiceIndices?: number[];
  consumedDiceIndices?: number[];
  groups?: number[][];
  consideredDice?: number;
  filteredOutDiceIndices?: number[];
  criticalSuccessDice?: number;
  normalSuccessDice?: number;
  failureDice?: number;
  criticalFailureDice?: number;
  outcomeValues?: Record<'critical-success' | 'critical-failure' | 'success' | 'failure', number>;
  baseSuccesses?: number;
  modifications?: Array<{
    ruleId: string;
    operation: string;
    before: number;
    after: number;
    detail: string;
  }>;
  targetRuleId?: string;
  cancelled?: boolean;
  dieTrace?: PostRollDieTrace[];
  searchStats?: { nodes: number; budget: number; optimal: boolean };
}

export interface PostRollEvaluation {
  successes: number;
  netSuccesses: number;
  rules: PostRollRuleResult[];
  diceCount: number;
  remainingDice?: number;
  consumedDice?: number;
}

export interface RolledFormula {
  formula: string;
  rolls: RolledDie[];
  total: number;
  modifiers: number;
  linear: boolean;
  requestedAdvantage: 'advantage' | 'disadvantage' | null;
  diceSet?: { id: string; name: string };
  crit?: 'high' | 'low' | null;
  advantage?: 'advantage' | 'disadvantage';
  /** Additional result calculated from individual dice by the GM-approved Template rules. */
  postRoll?: PostRollEvaluation;
}

export interface FormulaLimits {
  characters: number;
  completed: number;
  terms: number;
  dice: number;
  faces: number;
  depth: number;
  total: number;
  explosionsPerDie: number;
}

export const FORGE_FORMULA_LIMITS: Readonly<FormulaLimits> = Object.freeze({
  characters: 5000,
  completed: 160,
  terms: 20,
  dice: 100,
  faces: 1000,
  depth: 8,
  total: 1_000_000_000,
  explosionsPerDie: 10,
});
