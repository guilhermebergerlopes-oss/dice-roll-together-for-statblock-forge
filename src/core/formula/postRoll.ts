import type { RolledDie } from './types.ts';

export type PostRollComparisonOperator = '=' | '<' | '<=' | '>' | '>=';

/** A numeric setting can be fixed or read from the success output of an earlier rule. */
export type PostRollNumericInput = number | { ruleResult: string } | { expression: string };

export interface PostRollComparison {
  operator: PostRollComparisonOperator;
  value: PostRollNumericInput;
}

/** Multiple comparisons combined against the same die value. */
export interface PostRollConditionGroup {
  join: 'all' | 'any';
  conditions: PostRollComparison[];
}

export type PostRollConditionInput = PostRollComparison | PostRollConditionGroup;

/** Per-rule filter applied to the currently available dice before evaluation. */
export interface PostRollDieFilter {
  minValue?: number;
  maxValue?: number;
  /** Die face counts, read from RolledDie.max (e.g. 6, 8, 10, 20, 100). */
  dieSides?: number[];
  /** Exact case-insensitive matches against RolledDie.name or its notation (e.g. d6). */
  dieNames?: string[];
  /** Exact case-insensitive matches against a formula/Dice Set die label. */
  dieLabels?: string[];
}

/** A reusable named subset of the roll. Groups may overlap; consumption remains global. */
export type PostRollGroupSourceMode = 'selected' | 'not-selected' | 'die-outcome' | 'rule-result';

/** One membership test against the per-die trace or aggregate output of an earlier rule. */
export interface PostRollDieGroupSourceClause {
  ruleId: string;
  mode: PostRollGroupSourceMode;
  /** Used only by die-outcome mode. */
  outcomes?: PostRollDieOutcome[];
  /** Used only by rule-result mode; compares the earlier rule's aggregate output. */
  condition?: PostRollComparison;
}

/** A reference to another named group. Its filters and membership expression are evaluated recursively. */
export interface PostRollDieGroupReference {
  groupId: string;
}

/**
 * A group source is a boolean expression tree. Leaves can inspect earlier rule results
 * or reference another group; composite nodes may be nested to combine AND/OR logic.
 * Legacy single clauses and flat { join, clauses } objects remain valid.
 */
export interface PostRollDieGroupSourceSet {
  join: 'all' | 'any';
  clauses: PostRollDieGroupSourceExpression[];
}
export type PostRollDieGroupSourceExpression = PostRollDieGroupSourceClause | PostRollDieGroupReference | PostRollDieGroupSourceSet;
export type PostRollDieGroupSource = PostRollDieGroupSourceExpression;

const MAX_POST_ROLL_GROUP_SOURCE_DEPTH = 4;
const MAX_POST_ROLL_GROUP_SOURCE_NODES = 32;

export function postRollDieGroupSourceClauses(source: PostRollDieGroupSource | undefined): PostRollDieGroupSourceClause[] {
  if (!source) return [];
  if ('ruleId' in source) return [source];
  if ('groupId' in source) return [];
  return source.clauses.flatMap((clause) => postRollDieGroupSourceClauses(clause));
}

export function postRollDieGroupSourceGroupIds(source: PostRollDieGroupSource | undefined): string[] {
  if (!source) return [];
  if ('groupId' in source) return [source.groupId];
  if ('ruleId' in source) return [];
  return source.clauses.flatMap((clause) => postRollDieGroupSourceGroupIds(clause));
}

/** Expands every rule dependency reachable through a nested expression or group reference. */
export function postRollDieGroupSourceRuleClauses(
  source: PostRollDieGroupSource | undefined,
  groups: readonly PostRollDieGroupDefinition[],
  visited = new Set<string>(),
): PostRollDieGroupSourceClause[] {
  if (!source) return [];
  if ('ruleId' in source) return [source];
  if ('groupId' in source) {
    if (visited.has(source.groupId)) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(source.groupId);
    const referenced = groups.find((group) => group.id === source.groupId);
    return referenced ? postRollDieGroupSourceRuleClauses(referenced.source, groups, nextVisited) : [];
  }
  return source.clauses.flatMap((clause) => postRollDieGroupSourceRuleClauses(clause, groups, visited));
}

export interface PostRollDieGroupDefinition {
  id: string;
  name: string;
  /** Static die identity filter. An empty object is valid when a dynamic condition or source is present. */
  filter: PostRollDieFilter;
  /** Optional dynamic membership test evaluated against each die's rolled value. */
  resultCondition?: PostRollConditionInput;
  /** Optional membership derived from an earlier rule's per-die trace or aggregate result. */
  source?: PostRollDieGroupSource;
  /** Optional safe arithmetic/boolean expression evaluated for each die. */
  expression?: string;
}

export type PostRollGroupSelection = 'first-rolled' | 'last-rolled';
export type PostRollGroupOrder = 'first-rolled' | 'last-rolled' | 'highest-value' | 'lowest-value';
export type PostRollOutcomeCategory = 'critical-success' | 'critical-failure' | 'success' | 'failure';
export type PostRollResultModifierOperation = 'add' | 'subtract' | 'multiply' | 'divide' | 'set' | 'minimum' | 'maximum' | 'convert-outcomes' | 'replace-outcomes' | 'protect-outcomes' | 'cancel-result';
export type PostRollModifierDieSelection = 'first-rolled' | 'last-rolled' | 'highest-value' | 'lowest-value';

export interface PostRollAppliedModifier {
  ruleId: string;
  operation: PostRollResultModifierOperation;
  before: number;
  after: number;
  detail: string;
}
export const DEFAULT_POST_ROLL_OUTCOME_PRIORITY: readonly PostRollOutcomeCategory[] = Object.freeze([
  'critical-success', 'critical-failure', 'success', 'failure',
]);
export type PostRollCombinationSelection = 'max-groups' | 'fewest-dice' | 'most-dice' | 'highest-values' | 'lowest-values';
export interface PostRollSearchStats { nodes: number; budget: number; optimal: boolean; }

export interface PostRollRulePreset {
  id: string;
  name: string;
  rules: PostRollRule[];
  /** Optional named dice groups required by rules in this preset. */
  groups?: PostRollDieGroupDefinition[];
}

interface PostRollRuleBase {
  id: string;
  /** When true, dice selected by this rule are removed before the next rule runs. */
  consumeDice?: boolean;
  /** When set, this rule only examines the named group. Missing means the whole available pool. */
  groupId?: string;
  /** Additional per-rule filter intersected with the selected group. */
  dieFilter?: PostRollDieFilter;
}

export type PostRollRule =
  | (PostRollRuleBase & {
      type: 'success-count';
      when: PostRollConditionInput;
      successesPerDie: PostRollNumericInput;
    })
  | (PostRollRuleBase & {
      type: 'cancel-successes';
      successWhen: PostRollConditionInput;
      failureWhen: PostRollConditionInput;
      successesPerSuccess: PostRollNumericInput;
      cancelsPerFailure: PostRollNumericInput;
    })
  | (PostRollRuleBase & {
      type: 'matching-sets';
      matchSize: PostRollNumericInput;
      face: PostRollNumericInput | null;
      successesPerSet: PostRollNumericInput;
      selection?: PostRollGroupSelection;
      /** Limit how many valid groups score; omitted means all groups score. */
      maxGroups?: PostRollNumericInput;
      /** Deterministic priority when more valid groups exist than maxGroups. */
      groupOrder?: PostRollGroupOrder;
    })
  | (PostRollRuleBase & {
      type: 'sum-combination';
      target: PostRollNumericInput;
      successesPerGroup: PostRollNumericInput;
      selection?: PostRollCombinationSelection;
      maxGroups?: PostRollNumericInput;
      groupOrder?: PostRollGroupOrder;
      /** Maximum search nodes before returning the best solution found so far. */
      searchBudget?: number;
    })
  | (PostRollRuleBase & {
      type: 'total-threshold';
      target: PostRollNumericInput;
      step: PostRollNumericInput;
      successesPerStep: PostRollNumericInput;
    })
  | (PostRollRuleBase & {
      type: 'highest-lowest';
      pick: 'highest' | 'lowest';
      when: PostRollConditionInput;
      successes: PostRollNumericInput;
    })
  | (PostRollRuleBase & {
      type: 'sequence';
      length: PostRollNumericInput;
      direction: 'ascending' | 'descending';
      successesPerSequence: PostRollNumericInput;
      selection?: PostRollGroupSelection;
      maxGroups?: PostRollNumericInput;
      groupOrder?: PostRollGroupOrder;
    })
  | (PostRollRuleBase & {
      type: 'critical-outcomes';
      criticalSuccessWhen: PostRollConditionInput;
      successWhen: PostRollConditionInput;
      failureWhen: PostRollConditionInput;
      criticalFailureWhen: PostRollConditionInput;
      criticalSuccessesPerDie: PostRollNumericInput;
      successesPerDie: PostRollNumericInput;
      failurePenaltyPerDie: PostRollNumericInput;
      criticalFailurePenaltyPerDie: PostRollNumericInput;
      /** Classification priority when one die matches multiple outcome conditions. */
      priority?: PostRollOutcomeCategory[];
    })
  | (PostRollRuleBase & {
      type: 'result-modifier';
      targetRuleId: string;
      operation: 'add' | 'subtract' | 'multiply' | 'divide' | 'set' | 'minimum' | 'maximum';
      value: PostRollNumericInput;
      /** Optional condition evaluated against the target rule's current result. */
      when?: PostRollConditionInput;
    })
  | (PostRollRuleBase & {
      type: 'result-modifier';
      targetRuleId: string;
      operation: 'convert-outcomes' | 'replace-outcomes';
      fromOutcome: PostRollOutcomeCategory;
      toOutcome: PostRollOutcomeCategory;
      /** Required by convert-outcomes; omitted by replace-outcomes means all eligible dice. */
      count?: PostRollNumericInput;
      /** Optional condition evaluated against the target rule's current result. */
      when?: PostRollConditionInput;
      /** Optional condition evaluated against each candidate die's rolled value. */
      dieWhen?: PostRollConditionInput;
      /** Deterministic order used when more dice match than the configured count. */
      selection?: PostRollModifierDieSelection;
      /** Higher-priority changes override lower-priority changes; ties preserve the earlier rule. */
      priority?: number;
    })
  | (PostRollRuleBase & {
      type: 'result-modifier';
      targetRuleId: string;
      operation: 'protect-outcomes';
      outcomes: PostRollOutcomeCategory[];
      /** Optional condition evaluated against each protected die's rolled value. */
      dieWhen?: PostRollConditionInput;
      when?: PostRollConditionInput;
    })
  | (PostRollRuleBase & {
      type: 'result-modifier';
      targetRuleId: string;
      operation: 'cancel-result';
      /** Optional condition evaluated against the target rule's current result. */
      when?: PostRollConditionInput;
    });

export function createDefaultPostRollRule(type: PostRollRule['type'], id: string, targetRuleId = ''): PostRollRule {
  switch (type) {
    case 'success-count': return { id, type, consumeDice: false, when: { operator: '>=', value: 6 }, successesPerDie: 1 };
    case 'cancel-successes': return { id, type, consumeDice: false, successWhen: { operator: '>=', value: 6 }, failureWhen: { operator: '=', value: 1 }, successesPerSuccess: 1, cancelsPerFailure: 1 };
    case 'matching-sets': return { id, type, consumeDice: false, matchSize: 2, face: null, successesPerSet: 1 };
    case 'sum-combination': return { id, type, consumeDice: false, target: 10, successesPerGroup: 1, searchBudget: DEFAULT_SUM_SEARCH_BUDGET };
    case 'total-threshold': return { id, type, consumeDice: false, target: 10, step: 4, successesPerStep: 1 };
    case 'highest-lowest': return { id, type, consumeDice: false, pick: 'highest', when: { operator: '>=', value: 6 }, successes: 1 };
    case 'sequence': return { id, type, consumeDice: false, length: 3, direction: 'ascending', successesPerSequence: 1, selection: 'first-rolled' };
    case 'critical-outcomes': return {
      id, type, consumeDice: false,
      criticalSuccessWhen: { operator: '>=', value: 10 },
      successWhen: { operator: '>=', value: 8 },
      failureWhen: { operator: '<=', value: 2 },
      criticalFailureWhen: { operator: '<=', value: 1 },
      criticalSuccessesPerDie: 2, successesPerDie: 1,
      failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2,
    };
    case 'result-modifier': return { id, type, consumeDice: false, targetRuleId, operation: 'add', value: 1 };
  }
}

export type PostRollDieOutcome =
  | 'filtered-out' | 'neutral' | 'matched' | 'not-matched' | 'success' | 'failure'
  | 'success-and-failure' | 'grouped' | 'not-grouped' | 'not-selected'
  | 'selected' | 'below-threshold' | 'critical-success' | 'critical-failure' | 'group-excluded' | 'group-condition-excluded' | 'group-source-excluded' | 'group-expression-excluded';

export interface PostRollDieTrace {
  /** Original index in the complete roll result. */
  dieIndex: number;
  outcome: PostRollDieOutcome;
  /** Human-readable explanation, kept short for safe Roll Log transport. */
  reason: string;
  /** One-based group number when this die belongs to a selected group. */
  groupIndex?: number;
  consumed: boolean;
  /** Classification produced by the original Critical Outcomes rule, before modifiers. */
  baseOutcome?: PostRollOutcomeCategory;
  /** Priority of the last successful classification change; base classifications start below all modifier priorities. */
  classificationPriority?: number;
  /** Protected classifications cannot be changed by later conversion/replacement rules. */
  classificationProtected?: boolean;
}

export interface PostRollRuleResult {
  id: string;
  type: PostRollRule['type'];
  /** This is the rule's numeric output and can be referenced by later rules. */
  successes: number;
  detail: string;
  /** Number of dice removed from the pool by this rule. */
  consumedDice: number;
  /** Named group scope, when this rule is restricted to a group. */
  groupId?: string;
  groupName?: string;
  /** Original roll indexes admitted by the group's scope and the rule's local filter. */
  scopeDiceIndices: number[];
  /** Number of dice available to this rule before it runs. */
  inputDice: number;
  /** Number of dice left for the next rule after this rule runs. */
  remainingDice: number;
  /** Original roll indexes that contributed to this rule's result. */
  selectedDiceIndices: number[];
  /** Original roll indexes removed from the pipeline after this rule. */
  consumedDiceIndices: number[];
  /** Logical groups, expressed as original roll indexes (sets, combinations, sequences). */
  groups: number[][];
  /** Number of dice remaining after applying this rule's non-consuming filters. */
  consideredDice: number;
  /** Original roll indexes excluded by this rule's filter. */
  filteredOutDiceIndices: number[];
  criticalSuccessDice?: number;
  normalSuccessDice?: number;
  failureDice?: number;
  criticalFailureDice?: number;
  /** Signed scoring weight for each classification; present on critical-outcomes rules. */
  outcomeValues?: Record<PostRollOutcomeCategory, number>;
  /** Original score before the first modifier is applied. */
  baseSuccesses?: number;
  /** Ordered changes applied to this result by later rules. */
  modifications?: PostRollAppliedModifier[];
  /** Target of a result-modifier rule. */
  targetRuleId?: string;
  /** A cancelled result contributes zero and cannot be modified again. */
  cancelled?: boolean;
  /** Per-die decision trail for this rule, including filtered-out dice. */
  dieTrace: PostRollDieTrace[];
  /** Present for combinatorial searches; optimal=false means the configured budget stopped exploration. */
  searchStats?: PostRollSearchStats;
}

export interface PostRollEvaluation {
  /** Net successes after additive and cancellation rules, never below zero. */
  successes: number;
  /** Signed result before clamping; useful for explaining cancellation. */
  netSuccesses: number;
  rules: PostRollRuleResult[];
  /** Eligible dice at the beginning of the pipeline. */
  diceCount: number;
  /** Eligible dice remaining after the final rule. */
  remainingDice: number;
  /** Total dice consumed across the ordered rule pipeline. */
  consumedDice: number;
}

const MAX_RULES = 12;
const MAX_TARGET = 100_000;
const MAX_SUCCESS_VALUE = 1000;
export const DEFAULT_SUM_SEARCH_BUDGET = 50_000;
export const MIN_SUM_SEARCH_BUDGET = 100;
export const MAX_SUM_SEARCH_BUDGET = 500_000;
const RULE_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

interface IndexedDie {
  die: RolledDie;
  /** Original index in the full result, stable even as rules consume dice. */
  index: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isInt(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
}

function isNumericInput(
  value: unknown,
  previousIds: ReadonlySet<string>,
  min: number,
  max: number,
  groups: readonly PostRollDieGroupDefinition[] = [],
  integer = false,
  previousRules?: ReadonlyMap<string, Record<string, unknown>>,
): value is PostRollNumericInput {
  if (typeof value === 'number') return Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isSafeInteger(value));
  if (!isRecord(value) || Object.keys(value).length !== 1) return false;
  if (typeof value.ruleResult === 'string') {
    return RULE_ID_PATTERN.test(value.ruleResult) && previousIds.has(value.ruleResult);
  }
  if (typeof value.expression !== 'string' || !value.expression.trim()
    || value.expression.length > POST_ROLL_EXPRESSION_MAX_LENGTH) return false;
  return isValidPostRollNumericExpression(value.expression, previousIds, groups, integer, previousRules);
}

function isComparison(value: unknown, previousIds: ReadonlySet<string>, groups: readonly PostRollDieGroupDefinition[] = [], previousRules?: ReadonlyMap<string, Record<string, unknown>>): value is PostRollComparison {
  return isRecord(value)
    && Object.keys(value).length === 2
    && ['=', '<', '<=', '>', '>='].includes(String(value.operator))
    && isNumericInput(value.value, previousIds, -MAX_TARGET, MAX_TARGET, groups, false, previousRules);
}

function isConditionInput(value: unknown, previousIds: ReadonlySet<string>, groups: readonly PostRollDieGroupDefinition[] = [], previousRules?: ReadonlyMap<string, Record<string, unknown>>): value is PostRollConditionInput {
  if (isComparison(value, previousIds, groups, previousRules)) return true;
  if (!isRecord(value) || Object.keys(value).some((key) => !['join', 'conditions'].includes(key))
    || (value.join !== 'all' && value.join !== 'any') || !Array.isArray(value.conditions)
    || value.conditions.length < 2 || value.conditions.length > 8) return false;
  return value.conditions.every((condition) => isComparison(condition, previousIds, groups, previousRules));
}

function isValidOutcomePriority(value: unknown): value is PostRollOutcomeCategory[] {
  return Array.isArray(value) && value.length === DEFAULT_POST_ROLL_OUTCOME_PRIORITY.length
    && value.every((item) => DEFAULT_POST_ROLL_OUTCOME_PRIORITY.includes(item as PostRollOutcomeCategory))
    && new Set(value).size === DEFAULT_POST_ROLL_OUTCOME_PRIORITY.length;
}

function isPostRollDieFilter(value: unknown): value is PostRollDieFilter {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.some((key) => !['minValue', 'maxValue', 'dieSides', 'dieNames', 'dieLabels'].includes(key))) return false;
  if (value.minValue !== undefined && !isInt(value.minValue, -MAX_TARGET, MAX_TARGET)) return false;
  if (value.maxValue !== undefined && !isInt(value.maxValue, -MAX_TARGET, MAX_TARGET)) return false;
  if (typeof value.minValue === 'number' && typeof value.maxValue === 'number' && value.minValue > value.maxValue) return false;
  if (value.dieSides !== undefined && (!Array.isArray(value.dieSides) || value.dieSides.length < 1 || value.dieSides.length > 16
    || value.dieSides.some((side) => !isInt(side, 2, 1000)) || new Set(value.dieSides).size !== value.dieSides.length)) return false;
  for (const key of ['dieNames', 'dieLabels'] as const) {
    const list = value[key];
    if (list !== undefined && (!Array.isArray(list) || list.length < 1 || list.length > 16
      || list.some((entry) => typeof entry !== 'string' || !entry.trim() || entry.length > 40 || /[\u0000-\u001f\u007f]/.test(entry))
      || new Set(list.map((entry) => entry.toLocaleLowerCase())).size !== list.length)) return false;
  }
  return true;
}

const MAX_POST_ROLL_GROUPS = 8;
const POST_ROLL_DIE_OUTCOMES: readonly PostRollDieOutcome[] = [
  'filtered-out', 'neutral', 'matched', 'not-matched', 'success', 'failure', 'success-and-failure',
  'grouped', 'not-grouped', 'not-selected', 'selected', 'below-threshold', 'critical-success',
  'critical-failure', 'group-excluded', 'group-condition-excluded', 'group-source-excluded', 'group-expression-excluded',
];

/** Safe expression evaluator used by dynamic group membership. */
type PostRollExpressionAtom = number | boolean | string;
type PostRollExpressionToken = { type: 'number' | 'boolean' | 'string' | 'name' | 'operator' | 'end'; value: string | number | boolean };

const POST_ROLL_EXPRESSION_MAX_LENGTH = 500;
const POST_ROLL_EXPRESSION_MAX_TOKENS = 256;
const POST_ROLL_EXPRESSION_MAX_VALUE = 1_000_000_000;

export interface PostRollExpressionGroupValues {
  /** Original roll indexes that currently belong to the group. */
  indices: readonly number[];
  /** Values aligned with indices. */
  values: readonly number[];
}

export interface PostRollExpressionContext {
  /** Present for per-die membership expressions; omitted for aggregate numeric inputs. */
  die?: RolledDie;
  dieIndex?: number;
  /** Aggregate numeric inputs may only use rule/group-level helpers, never per-die predicates. */
  allowPerDie?: boolean;
  ruleResults: ReadonlyMap<string, PostRollRuleResult>;
  /** Numeric character-field snapshot captured when this roll was requested. */
  fieldValues?: ReadonlyMap<string, number>;
  /** Resolved against the currently available pool; nested group dependencies are evaluated lazily. */
  groupValues?: (groupId: string) => PostRollExpressionGroupValues | null;
  /** Resolves original roll indices for per-die helpers that inspect matching sets. */
  dieByIndex?: (index: number) => RolledDie | undefined;
}

/** Numeric field keys referenced by fieldValue("key") in rule/group expressions. */
export function postRollExpressionFieldIds(expression: string | undefined): string[] {
  if (!expression) return [];
  const ids = new Set<string>();
  const pattern = /\bfieldValue\s*\(\s*["']([A-Za-z0-9_-]{1,100})["']\s*\)/gi;
  for (const match of expression.matchAll(pattern)) ids.add(match[1]!);
  return [...ids];
}

export function postRollRulesFieldIds(rules: readonly PostRollRule[], groups: readonly PostRollDieGroupDefinition[] = []): string[] {
  const expressions: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      if (/fieldValue\s*\(/i.test(value)) expressions.push(value);
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value as Record<string, unknown>).forEach(visit);
  };
  visit(rules); visit(groups);
  return [...new Set(expressions.flatMap(postRollExpressionFieldIds))];
}

/** Rule IDs referenced by the explicitly whitelisted rule helper functions. */
export function postRollDieGroupExpressionRuleIds(expression: string | undefined): string[] {
  if (!expression) return [];
  const ids = new Set<string>();
  const pattern = /\b(?:ruleResult|ruleSelected|ruleConsumed|ruleOutcome|ruleSelectedCount|ruleConsumedCount|ruleRemainingCount|ruleInputCount|ruleGroupCount)\s*\(\s*["']([A-Za-z0-9_-]{1,40})["']/g;
  for (const match of expression.matchAll(pattern)) ids.add(match[1]!);
  const outcomePattern = /\b(?:groupOutcomeCount|groupOutcomeScore)\s*\(\s*["'][A-Za-z0-9_-]{1,40}["']\s*,\s*["']([A-Za-z0-9_-]{1,40})["']/g;
  for (const match of expression.matchAll(outcomePattern)) ids.add(match[1]!);
  return [...ids];
}

/** Matching-set rule references used by ruleGroupCount(ruleId, dieLabel). */
export function postRollDieGroupExpressionMatchingSetRuleIds(expression: string | undefined): string[] {
  if (!expression) return [];
  const ids = new Set<string>();
  const pattern = /\bruleGroupCount\s*\(\s*["']([A-Za-z0-9_-]{1,40})["']/g;
  for (const match of expression.matchAll(pattern)) ids.add(match[1]!);
  return [...ids];
}

/** Rule references used by helpers that inspect a rule's per-die classification trace. */
export function postRollDieGroupExpressionOutcomeRuleIds(expression: string | undefined): string[] {
  if (!expression) return [];
  const ids = new Set<string>();
  const pattern = /\b(?:groupOutcomeCount|groupOutcomeScore)\s*\(\s*["'][A-Za-z0-9_-]{1,40}["']\s*,\s*["']([A-Za-z0-9_-]{1,40})["']/g;
  for (const match of expression.matchAll(pattern)) ids.add(match[1]!);
  return [...ids];
}

/** Named-group dependencies used by group aggregate and set-operation helpers. */
export function postRollDieGroupExpressionGroupIds(expression: string | undefined): string[] {
  if (!expression) return [];
  const ids = new Set<string>();
  const single = /\b(?:groupCount|groupSum|groupAvg|groupAverage|groupMin|groupMax|groupMedian|groupContains|groupOutcomeCount|groupOutcomeScore)\s*\(\s*["']([A-Za-z0-9_-]{1,40})["']/g;
  const pairs = /\b(?:groupIntersectionCount|groupUnionCount|groupDifferenceCount|groupSymmetricDifferenceCount|groupIntersectionSum|groupUnionSum|groupDifferenceSum)\s*\(\s*["']([A-Za-z0-9_-]{1,40})["']\s*,\s*["']([A-Za-z0-9_-]{1,40})["']/g;
  for (const match of expression.matchAll(single)) ids.add(match[1]!);
  for (const match of expression.matchAll(pairs)) { ids.add(match[1]!); ids.add(match[2]!); }
  return [...ids];
}

function isValidPostRollNumericExpression(
  expression: string,
  previousIds: ReadonlySet<string>,
  groups: readonly PostRollDieGroupDefinition[],
  integer = false,
  previousRules?: ReadonlyMap<string, Record<string, unknown>>,
): boolean {
  if (!expression.trim() || expression.length > POST_ROLL_EXPRESSION_MAX_LENGTH
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(expression)) return false;
  const directRuleIds = postRollDieGroupExpressionRuleIds(expression);
  if (directRuleIds.some((id) => !previousIds.has(id))) return false;
  const outcomeRuleIds = postRollDieGroupExpressionOutcomeRuleIds(expression);
  if (outcomeRuleIds.some((id) => previousRules?.get(id)?.type !== 'critical-outcomes')) return false;
  const matchingSetRuleIds = postRollDieGroupExpressionMatchingSetRuleIds(expression);
  if (matchingSetRuleIds.some((id) => previousRules?.get(id)?.type !== 'matching-sets')) return false;
  const groupIds = postRollDieGroupExpressionGroupIds(expression);
  const groupById = new Map(groups.map((group) => [group.id, group] as const));
  if (groupIds.some((id) => !groupById.has(id))) return false;
  const dependencies = [...new Set(groupIds.flatMap((id) => postRollDieGroupDependencyRuleIds(id, groups)))];
  if (dependencies.some((id) => !previousIds.has(id))) return false;
  const fakeResults = new Map<string, PostRollRuleResult>();
  for (const id of [...new Set([...directRuleIds, ...dependencies])]) fakeResults.set(id, {
    id, type: outcomeRuleIds.includes(id) ? 'critical-outcomes' : matchingSetRuleIds.includes(id) ? 'matching-sets' : 'success-count', successes: 2, detail: '', consumedDice: 0, scopeDiceIndices: [], inputDice: 2,
    remainingDice: 2, selectedDiceIndices: matchingSetRuleIds.includes(id) ? [0, 1] : [], consumedDiceIndices: [], groups: matchingSetRuleIds.includes(id) ? [[0, 1]] : [], consideredDice: 2,
    filteredOutDiceIndices: [],
    dieTrace: outcomeRuleIds.includes(id)
      ? [
        { dieIndex: 0, outcome: 'success', reason: 'validation', consumed: false },
        { dieIndex: 1, outcome: 'failure', reason: 'validation', consumed: false },
      ] : [],
    ...(outcomeRuleIds.includes(id) ? { outcomeValues: { 'critical-success': 2, success: 1, failure: -1, 'critical-failure': -2 } } : {}),
  });
  const result = evaluatePostRollExpression(expression, {
    ruleResults: fakeResults,
    fieldValues: new Map(postRollExpressionFieldIds(expression).map((id) => [id, 1])),
    groupValues: (id) => groupById.has(id) ? { indices: [0, 1], values: [3, 4] } : null,
    allowPerDie: false,
  });
  return typeof result === 'number' && Number.isFinite(result)
    && Math.abs(result) <= POST_ROLL_EXPRESSION_MAX_VALUE && result >= -MAX_TARGET && result <= MAX_TARGET
    && (!integer || Number.isSafeInteger(result));
}

function evaluatePostRollExpression(
  source: string,
  context: PostRollExpressionContext,
): PostRollExpressionAtom | null {
  const text = source.trim();
  if (!text || text.length > POST_ROLL_EXPRESSION_MAX_LENGTH) return null;
  const tokens: PostRollExpressionToken[] = [];
  const pattern = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(true|false)\b|([A-Za-z_][A-Za-z0-9_.]*)|(>=|<=|==|!=|&&|\|\||[,()?+:\-*/%<>!]))/gyi;
  let offset = 0;
  while (offset < text.length) {
    pattern.lastIndex = offset;
    const match = pattern.exec(text);
    if (!match || match.index !== offset) return null;
    if (match[1] !== undefined) tokens.push({ type: 'number', value: Number(match[1]) });
    else if (match[2] !== undefined) {
      let value = match[2];
      if (value.startsWith('"')) {
        try { value = JSON.parse(value) as string; } catch { return null; }
      } else {
        value = value.slice(1, -1).replace(/\\([\\'])/g, '$1').replace(/\\n/g, '\n');
      }
      tokens.push({ type: 'string', value });
    } else if (match[3] !== undefined) tokens.push({ type: 'boolean', value: match[3].toLowerCase() === 'true' });
    else if (match[4] !== undefined) tokens.push({ type: 'name', value: match[4] });
    else if (match[5] !== undefined) tokens.push({ type: 'operator', value: match[5] });
    offset = pattern.lastIndex;
    if (tokens.length > POST_ROLL_EXPRESSION_MAX_TOKENS) return null;
  }
  tokens.push({ type: 'end', value: '' });

  let cursor = 0;
  const peek = (): PostRollExpressionToken => tokens[cursor] ?? { type: 'end', value: '' };
  const take = (): PostRollExpressionToken => tokens[cursor++] ?? { type: 'end', value: '' };
  const operator = (): string => peek().type === 'operator' ? String(peek().value) : '';
  const consume = (expected: string): boolean => { if (operator() !== expected) return false; take(); return true; };
  const bounded = (value: number): number | null => Number.isFinite(value) && Math.abs(value) <= POST_ROLL_EXPRESSION_MAX_VALUE ? value : null;
  const truthy = (value: PostRollExpressionAtom): boolean => typeof value === 'boolean' ? value : typeof value === 'number' && value !== 0;
  const readRule = (id: string): PostRollRuleResult | undefined => context.ruleResults.get(id);

  const logicalOr = (): PostRollExpressionAtom | null => {
    let value = logicalAnd();
    while (value !== null && consume('||')) {
      const right = logicalAnd();
      if (right === null) return null;
      value = truthy(value) || truthy(right);
    }
    return value;
  };
  const conditional = (): PostRollExpressionAtom | null => {
    const condition = logicalOr();
    if (condition === null || !consume('?')) return condition;
    const whenTrue = conditional();
    if (whenTrue === null || !consume(':')) return null;
    const whenFalse = conditional();
    return whenFalse === null ? null : (truthy(condition) ? whenTrue : whenFalse);
  };
  const parseStringArgs = (count: number): string[] | null => {
    const args: PostRollExpressionAtom[] = [];
    if (operator() !== ')') {
      for (;;) {
        const value = conditional();
        if (value === null) return null;
        args.push(value);
        if (!consume(',')) break;
      }
    }
    if (!consume(')') || args.length !== count || args.some((value) => typeof value !== 'string')) return null;
    return args as string[];
  };
  const callRuleFunction = (name: string): PostRollExpressionAtom | null => {
    if (name === 'ruleresult' || name === 'ruleselected' || name === 'ruleconsumed'
      || name === 'ruleselectedcount' || name === 'ruleconsumedcount' || name === 'ruleremainingcount' || name === 'ruleinputcount') {
      const args = parseStringArgs(1);
      if (!args) return null;
      const result = readRule(args[0]!);
      if (!result) return null;
      if (name === 'ruleresult') return bounded(result.successes);
      if (name === 'ruleselected') return context.allowPerDie === false || context.dieIndex === undefined ? null : result.selectedDiceIndices.includes(context.dieIndex);
      if (name === 'ruleconsumed') return context.allowPerDie === false || context.dieIndex === undefined ? null : result.consumedDiceIndices.includes(context.dieIndex);
      if (name === 'ruleselectedcount') return bounded(result.selectedDiceIndices.length);
      if (name === 'ruleconsumedcount') return bounded(result.consumedDice);
      if (name === 'ruleremainingcount') return bounded(result.remainingDice);
      return bounded(result.inputDice);
    }
    if (name === 'rulegroupcount') {
      const args = parseStringArgs(2);
      if (!args || context.allowPerDie === false || context.dieIndex === undefined) return null;
      const result = readRule(args[0]!);
      if (!result || result.type !== 'matching-sets') return null;
      const matchingSet = result.groups.find((indices) => indices.includes(context.dieIndex!));
      if (!matchingSet) return 0;
      const label = args[1]!.toLocaleLowerCase();
      return bounded(matchingSet.filter((index) => context.dieByIndex?.(index)?.label?.toLocaleLowerCase() === label).length);
    }
    if (name === 'fieldvalue') {
      const args = parseStringArgs(1);
      if (!args) return null;
      const value = context.fieldValues?.get(args[0]!);
      return typeof value === 'number' && Number.isFinite(value) ? bounded(value) : null;
    }
    if (name === 'ruleoutcome') {
      const args = parseStringArgs(2);
      if (!args || !POST_ROLL_DIE_OUTCOMES.includes(args[1] as PostRollDieOutcome)) return null;
      if (context.allowPerDie === false || context.dieIndex === undefined) return null;
      const trace = readRule(args[0]!)?.dieTrace.find((item) => item.dieIndex === context.dieIndex);
      return trace ? trace.outcome === args[1] : false;
    }
    const singleGroupFunctions = new Set(['groupcount', 'groupsum', 'groupavg', 'groupaverage', 'groupmin', 'groupmax', 'groupmedian', 'groupcontains']);
    if (singleGroupFunctions.has(name)) {
      const args = parseStringArgs(1);
      if (!args) return null;
      const group = context.groupValues?.(args[0]!);
      if (!group || group.indices.length !== group.values.length) return null;
      if (name === 'groupcontains') return context.allowPerDie === false || context.dieIndex === undefined ? null : group.indices.includes(context.dieIndex);
      if (name === 'groupcount') return bounded(group.indices.length);
      const sum = group.values.reduce((total, value) => total + value, 0);
      if (name === 'groupsum') return bounded(sum);
      if (group.values.length === 0) return null;
      const values = [...group.values].sort((left, right) => left - right);
      if (name === 'groupavg' || name === 'groupaverage') return bounded(sum / values.length);
      if (name === 'groupmin') return bounded(values[0]!);
      if (name === 'groupmax') return bounded(values[values.length - 1]!);
      const middle = Math.floor(values.length / 2);
      return bounded(values.length % 2 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2);
    }
    if (name === 'groupoutcomecount' || name === 'groupoutcomescore') {
      const args = parseStringArgs(name === 'groupoutcomecount' ? 3 : 2);
      if (!args) return null;
      const group = context.groupValues?.(args[0]!);
      const result = readRule(args[1]!);
      if (!group || !result || result.type !== 'critical-outcomes' || !result.outcomeValues) return null;
      const members = new Set(group.indices);
      if (name === 'groupoutcomecount') {
        const outcome = args[2] as PostRollOutcomeCategory;
        if (!DEFAULT_POST_ROLL_OUTCOME_PRIORITY.includes(outcome)) return null;
        return bounded(result.dieTrace.filter((trace) => members.has(trace.dieIndex) && trace.outcome === outcome).length);
      }
      const scoreByOutcome: Record<PostRollOutcomeCategory, number> = result.outcomeValues;
      const total = result.dieTrace.reduce((sum, trace) => {
        return members.has(trace.dieIndex) && trace.outcome in scoreByOutcome
          ? sum + scoreByOutcome[trace.outcome as PostRollOutcomeCategory] : sum;
      }, 0);
      return bounded(total);
    }
    const setGroupFunctions = new Set([
      'groupintersectioncount', 'groupunioncount', 'groupdifferencecount', 'groupsymmetricdifferencecount',
      'groupintersectionsum', 'groupunionsum', 'groupdifferencesum',
    ]);
    if (setGroupFunctions.has(name)) {
      const args = parseStringArgs(2);
      if (!args) return null;
      const left = context.groupValues?.(args[0]!);
      const right = context.groupValues?.(args[1]!);
      if (!left || !right || left.indices.length !== left.values.length || right.indices.length !== right.values.length) return null;
      const leftValues = new Map(left.indices.map((index, position) => [index, left.values[position]!] as const));
      const rightValues = new Map(right.indices.map((index, position) => [index, right.values[position]!] as const));
      const leftIds = new Set(left.indices);
      const rightIds = new Set(right.indices);
      let selected: number[];
      if (name.startsWith('groupintersection')) selected = [...leftIds].filter((index) => rightIds.has(index));
      else if (name.startsWith('groupunion')) selected = [...new Set([...leftIds, ...rightIds])];
      else if (name.startsWith('groupsymmetric')) selected = [...new Set([...leftIds, ...rightIds])].filter((index) => leftIds.has(index) !== rightIds.has(index));
      else selected = [...leftIds].filter((index) => !rightIds.has(index));
      selected.sort((a, b) => a - b);
      if (name.endsWith('count')) return bounded(selected.length);
      const valueByIndex = new Map([...rightValues, ...leftValues]);
      return bounded(selected.reduce((total, index) => total + (valueByIndex.get(index) ?? 0), 0));
    }
    return null;
  };

  const primary = (): PostRollExpressionAtom | null => {
    const token = take();
    if (token.type === 'number') return bounded(Number(token.value));
    if (token.type === 'boolean' || token.type === 'string') return token.value as boolean | string;
    if (token.type === 'name') {
      const rawName = String(token.value);
      const name = rawName.toLowerCase();
      if (consume('(')) {
        if (['floor', 'ceil', 'round', 'abs', 'min', 'max'].includes(name)) {
          const args: PostRollExpressionAtom[] = [];
          if (operator() !== ')') {
            for (;;) {
              const argument = conditional();
              if (argument === null) return null;
              args.push(argument);
              if (!consume(',')) break;
            }
          }
          if (!consume(')') || args.length === 0 || args.some((value) => typeof value !== 'number')) return null;
          const numbers = args as number[];
          if (name !== 'min' && name !== 'max' && numbers.length !== 1) return null;
          const value = name === 'floor' ? Math.floor(numbers[0]!)
            : name === 'ceil' ? Math.ceil(numbers[0]!)
              : name === 'round' ? Math.round(numbers[0]!)
                : name === 'abs' ? Math.abs(numbers[0]!)
                  : name === 'min' ? Math.min(...numbers) : Math.max(...numbers);
          return bounded(value);
        }
        return callRuleFunction(name);
      }
      if (name.startsWith('die.')) {
        if (context.allowPerDie === false || !context.die || context.dieIndex === undefined) return null;
        if (name === 'die.value') return bounded(context.die.value);
        if (name === 'die.index') return bounded(context.dieIndex);
        if (name === 'die.sides' || name === 'die.max') return bounded(context.die.max);
        if (name === 'die.min') return bounded(context.die.min ?? 1);
        if (name === 'die.label') return context.die.label ?? '';
        if (name === 'die.name') return context.die.name ?? context.die.die;
      }
      return null;
    }
    if (token.type === 'operator' && token.value === '(') {
      const value = conditional();
      return value !== null && consume(')') ? value : null;
    }
    return null;
  };
  const unary = (): PostRollExpressionAtom | null => {
    const op = operator();
    if (op === '+' || op === '-' || op === '!') {
      take();
      const value = unary();
      if (value === null) return null;
      if (op === '!') return !truthy(value);
      if (typeof value !== 'number') return null;
      return bounded(op === '-' ? -value : value);
    }
    return primary();
  };
  const product = (): PostRollExpressionAtom | null => {
    let value = unary();
    while (value !== null && ['*', '/', '%'].includes(operator())) {
      const op = String(take().value);
      const right = unary();
      if (typeof value !== 'number' || typeof right !== 'number' || ((op === '/' || op === '%') && right === 0)) return null;
      value = bounded(op === '*' ? value * right : op === '/' ? value / right : value % right);
    }
    return value;
  };
  const sum = (): PostRollExpressionAtom | null => {
    let value = product();
    while (value !== null && (operator() === '+' || operator() === '-')) {
      const op = String(take().value);
      const right = product();
      if (typeof value !== 'number' || typeof right !== 'number') return null;
      value = bounded(op === '+' ? value + right : value - right);
    }
    return value;
  };
  const comparison = (): PostRollExpressionAtom | null => {
    let value = sum();
    while (value !== null && ['>', '>=', '<', '<='].includes(operator())) {
      const op = String(take().value);
      const right = sum();
      if (typeof value !== 'number' || typeof right !== 'number') return null;
      value = op === '>' ? value > right : op === '>=' ? value >= right : op === '<' ? value < right : value <= right;
    }
    return value;
  };
  const equality = (): PostRollExpressionAtom | null => {
    let value = comparison();
    while (value !== null && (operator() === '==' || operator() === '!=')) {
      const op = String(take().value);
      const right = comparison();
      if (right === null || typeof value !== typeof right) return null;
      value = op === '==' ? value === right : value !== right;
    }
    return value;
  };
  function logicalAnd(): PostRollExpressionAtom | null {
    let value = equality();
    while (value !== null && consume('&&')) {
      const right = equality();
      if (right === null) return null;
      value = truthy(value) && truthy(right);
    }
    return value;
  }

  const result = conditional();
  return result !== null && peek().type === 'end' ? result : null;
}

function isValidPostRollDieGroupExpression(expression: unknown): expression is string {
  if (typeof expression !== 'string' || !expression.trim() || expression.length > POST_ROLL_EXPRESSION_MAX_LENGTH
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(expression)
    || postRollDieGroupExpressionOutcomeRuleIds(expression).length > 0) return false;
  const ruleIds = postRollDieGroupExpressionRuleIds(expression);
  const matchingSetRuleIds = postRollDieGroupExpressionMatchingSetRuleIds(expression);
  const fakeResults = new Map<string, PostRollRuleResult>();
  for (const id of ruleIds) fakeResults.set(id, {
    id, type: matchingSetRuleIds.includes(id) ? 'matching-sets' : 'success-count', successes: 1, detail: '', consumedDice: 0, scopeDiceIndices: [0, 1], inputDice: 2,
    remainingDice: 2, selectedDiceIndices: matchingSetRuleIds.includes(id) ? [0, 1] : [0], consumedDiceIndices: [], groups: matchingSetRuleIds.includes(id) ? [[0, 1]] : [], consideredDice: 2,
    filteredOutDiceIndices: [], dieTrace: [{ dieIndex: 0, outcome: 'success', reason: 'validation', consumed: false }],
  });
  const result = evaluatePostRollExpression(expression, {
    die: { die: 'd10', value: 10, max: 10, label: 'hunger' }, dieIndex: 0, ruleResults: fakeResults,
    fieldValues: new Map(postRollExpressionFieldIds(expression).map((id) => [id, 1])),
    groupValues: () => ({ indices: [0, 1], values: [10, 10] }),
    dieByIndex: (index) => index === 0 ? { die: 'd10', value: 10, max: 10, label: 'hunger' } : { die: 'd10', value: 10, max: 10, label: 'normal' },
    allowPerDie: true,
  });
  return typeof result === 'boolean';
}

/** Collects rule dependencies from an expression and all referenced nested groups. */
export function postRollDieGroupDependencyRuleIds(
  groupId: string,
  groups: readonly PostRollDieGroupDefinition[],
  visited = new Set<string>(),
): string[] {
  if (visited.has(groupId)) return [];
  const group = groups.find((item) => item.id === groupId);
  if (!group) return [];
  const nextVisited = new Set(visited);
  nextVisited.add(groupId);
  const ids = [
    ...postRollDieGroupExpressionRuleIds(group.expression),
    ...postRollDieGroupSourceRuleClauses(group.source, groups).map((clause) => clause.ruleId),
    ...postRollDieGroupSourceGroupIds(group.source).flatMap((id) => postRollDieGroupDependencyRuleIds(id, groups, nextVisited)),
    ...postRollDieGroupExpressionGroupIds(group.expression).flatMap((id) => postRollDieGroupDependencyRuleIds(id, groups, nextVisited)),
  ];
  return [...new Set(ids)];
}


function isPostRollDieGroupSourceClause(value: unknown): value is PostRollDieGroupSourceClause {
  if (!isRecord(value) || Object.keys(value).some((key) => !['ruleId', 'mode', 'outcomes', 'condition'].includes(key))
    || typeof value.ruleId !== 'string' || !RULE_ID_PATTERN.test(value.ruleId)) return false;
  if (value.mode === 'die-outcome') {
    return Array.isArray(value.outcomes) && value.outcomes.length >= 1 && value.outcomes.length <= POST_ROLL_DIE_OUTCOMES.length
      && value.outcomes.every((outcome) => POST_ROLL_DIE_OUTCOMES.includes(outcome as PostRollDieOutcome))
      && new Set(value.outcomes).size === value.outcomes.length && value.condition === undefined;
  }
  if (value.mode === 'rule-result') {
    const condition = value.condition;
    if (!isRecord(condition) || Object.keys(condition).length !== 2
      || !['=', '<', '<=', '>', '>='].includes(String(condition.operator))) return false;
    const input = condition.value;
    const validInput = isInt(input, -MAX_TARGET, MAX_TARGET)
      || (isRecord(input) && typeof input.ruleResult === 'string' && RULE_ID_PATTERN.test(input.ruleResult) && Object.keys(input).length === 1);
    return validInput && value.outcomes === undefined;
  }
  return ['selected', 'not-selected'].includes(String(value.mode))
    && value.outcomes === undefined && value.condition === undefined;
}

function isPostRollDieGroupSource(
  value: unknown,
  depth = 0,
  state: { nodes: number } = { nodes: 0 },
): value is PostRollDieGroupSource {
  if (!isRecord(value) || depth > MAX_POST_ROLL_GROUP_SOURCE_DEPTH || ++state.nodes > MAX_POST_ROLL_GROUP_SOURCE_NODES) return false;
  // Backward-compatible rule-source leaf.
  if ('ruleId' in value) return isPostRollDieGroupSourceClause(value);
  // Named-group reference leaf.
  if ('groupId' in value) return Object.keys(value).length === 1
    && typeof value.groupId === 'string' && RULE_ID_PATTERN.test(value.groupId);
  if (Object.keys(value).some((key) => !['join', 'clauses'].includes(key))
    || (value.join !== 'all' && value.join !== 'any') || !Array.isArray(value.clauses)
    || value.clauses.length < 2 || value.clauses.length > 8
    || !value.clauses.every((clause) => isPostRollDieGroupSource(clause, depth + 1, state))) return false;
  const signatures = value.clauses.map((clause) => JSON.stringify(clause));
  return new Set(signatures).size === signatures.length;
}

/** Strictly validates named groups attached to a Dice Field. Rule ordering is checked in isPostRollRules. */
export function isPostRollDieGroups(value: unknown): value is PostRollDieGroupDefinition[] {
  if (!Array.isArray(value) || value.length > MAX_POST_ROLL_GROUPS) return false;
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const group of value) {
    if (!isRecord(group) || Object.keys(group).some((key) => !['id', 'name', 'filter', 'resultCondition', 'source', 'expression'].includes(key))
      || typeof group.id !== 'string' || !RULE_ID_PATTERN.test(group.id)
      || typeof group.name !== 'string' || !group.name.trim() || group.name.length > 40 || /[\u0000-\u001f\u007f]/.test(group.name)
      || ids.has(group.id) || names.has(group.name.trim().toLocaleLowerCase())
      || !isPostRollDieFilter(group.filter)
      || (Object.keys(group.filter).length === 0 && group.resultCondition === undefined && group.source === undefined && group.expression === undefined)
      || (group.resultCondition !== undefined && !isConditionInput(group.resultCondition, new Set()))
      || (group.source !== undefined && !isPostRollDieGroupSource(group.source))
      || (group.expression !== undefined && !isValidPostRollDieGroupExpression(group.expression))) return false;
    ids.add(group.id);
    names.add(group.name.trim().toLocaleLowerCase());
  }
  const byId = new Map((value as PostRollDieGroupDefinition[]).map((group) => [group.id, group] as const));
  for (const group of value as PostRollDieGroupDefinition[]) {
    if (postRollDieGroupSourceGroupIds(group.source).some((id) => !byId.has(id))
      || postRollDieGroupExpressionGroupIds(group.expression).some((id) => !byId.has(id))) return false;
  }
  // Reject self-reference and longer cycles across source and expression references.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return false;
    if (visited.has(id)) return true;
    visiting.add(id);
    const group = byId.get(id);
    const dependencies = [
      ...postRollDieGroupSourceGroupIds(group?.source),
      ...postRollDieGroupExpressionGroupIds(group?.expression),
    ];
    for (const dependency of dependencies) {
      if (!visit(dependency)) return false;
    }
    visiting.delete(id);
    visited.add(id);
    return true;
  };
  return [...byId.keys()].every(visit);
}

export function clonePostRollDieGroups(groups: readonly PostRollDieGroupDefinition[]): PostRollDieGroupDefinition[] {
  if (!isPostRollDieGroups(groups)) throw new Error('The post-roll dice groups are invalid.');
  return JSON.parse(JSON.stringify(groups)) as PostRollDieGroupDefinition[];
}


/** Strictly validates persisted Template rule data before the GM accepts it as executable. */
export function isPostRollRules(value: unknown, groups: unknown = []): value is PostRollRule[] {
  if (!Array.isArray(value) || value.length > MAX_RULES || !isPostRollDieGroups(groups)) return false;
  const groupIds = new Set(groups.map((group) => group.id));
  const allRuleIds = new Set(value.filter((item): item is Record<string, unknown> => isRecord(item))
    .map((item) => typeof item.id === 'string' ? item.id : '').filter(Boolean));
  if ((groups as PostRollDieGroupDefinition[]).some((group) =>
    postRollDieGroupExpressionRuleIds(group.expression).some((dependencyId) => !allRuleIds.has(dependencyId)))) return false;
  const ids = new Set<string>();
  const previousRules = new Map<string, Record<string, unknown>>();
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !RULE_ID_PATTERN.test(raw.id) || ids.has(raw.id)
      || (raw.consumeDice !== undefined && typeof raw.consumeDice !== 'boolean')
      || (raw.groupId !== undefined && (typeof raw.groupId !== 'string' || !groupIds.has(raw.groupId)))
      || (raw.dieFilter !== undefined && !isPostRollDieFilter(raw.dieFilter))) return false;
    if (raw.groupId !== undefined) {
      const selectedGroup = groups.find((group) => group.id === raw.groupId);
      const dependencies = selectedGroup ? postRollDieGroupDependencyRuleIds(selectedGroup.id, groups) : [];
      const sourceClauses = postRollDieGroupSourceRuleClauses(selectedGroup?.source, groups);
      const matchingSetReferences = groups.flatMap((candidate) => postRollDieGroupExpressionMatchingSetRuleIds(candidate.expression))
        .filter((dependencyId) => dependencies.includes(dependencyId));
      if (dependencies.some((dependencyId) => !ids.has(dependencyId))
        || matchingSetReferences.some((dependencyId) => previousRules.get(dependencyId)?.type !== 'matching-sets')
        || sourceClauses.some((clause) => clause.mode === 'rule-result' && typeof clause.condition?.value === 'object'
          && 'ruleResult' in clause.condition.value && !ids.has(clause.condition.value.ruleResult))) return false;
    }
    let valid = false;
    switch (raw.type) {
      case 'success-count':
        valid = isConditionInput(raw.when, ids, groups, previousRules)
          && isNumericInput(raw.successesPerDie, ids, 1, MAX_SUCCESS_VALUE, groups, false, previousRules);
        break;
      case 'cancel-successes':
        valid = isConditionInput(raw.successWhen, ids, groups, previousRules) && isConditionInput(raw.failureWhen, ids, groups, previousRules)
          && isNumericInput(raw.successesPerSuccess, ids, 1, MAX_SUCCESS_VALUE, groups, false, previousRules)
          && isNumericInput(raw.cancelsPerFailure, ids, 1, MAX_SUCCESS_VALUE, groups, false, previousRules);
        break;
      case 'matching-sets':
        valid = isNumericInput(raw.matchSize, ids, 2, 20, groups, true, previousRules)
          && (raw.face === null || isNumericInput(raw.face, ids, 1, MAX_TARGET, groups, true, previousRules))
          && isNumericInput(raw.successesPerSet, ids, 1, MAX_SUCCESS_VALUE, groups, false, previousRules)
          && (raw.selection === undefined || raw.selection === 'first-rolled' || raw.selection === 'last-rolled')
          && (raw.maxGroups === undefined || isNumericInput(raw.maxGroups, ids, 1, 500, groups, true, previousRules))
          && (raw.groupOrder === undefined || ['first-rolled', 'last-rolled', 'highest-value', 'lowest-value'].includes(String(raw.groupOrder)));
        break;
      case 'sum-combination':
        valid = isNumericInput(raw.target, ids, 1, MAX_TARGET, groups, false, previousRules)
          && isNumericInput(raw.successesPerGroup, ids, 1, MAX_SUCCESS_VALUE, groups, false, previousRules)
          && (raw.selection === undefined || ['max-groups', 'fewest-dice', 'most-dice', 'highest-values', 'lowest-values'].includes(String(raw.selection)))
          && (raw.maxGroups === undefined || isNumericInput(raw.maxGroups, ids, 1, 500, groups, true, previousRules))
          && (raw.groupOrder === undefined || ['first-rolled', 'last-rolled', 'highest-value', 'lowest-value'].includes(String(raw.groupOrder)))
          && (raw.searchBudget === undefined || isInt(raw.searchBudget, MIN_SUM_SEARCH_BUDGET, MAX_SUM_SEARCH_BUDGET));
        break;
      case 'total-threshold':
        valid = isNumericInput(raw.target, ids, 0, MAX_TARGET, groups, false, previousRules)
          && isNumericInput(raw.step, ids, 1, MAX_TARGET, groups, false, previousRules)
          && isNumericInput(raw.successesPerStep, ids, 1, MAX_SUCCESS_VALUE, groups, false, previousRules);
        break;
      case 'highest-lowest':
        valid = (raw.pick === 'highest' || raw.pick === 'lowest')
          && isConditionInput(raw.when, ids, groups, previousRules) && isNumericInput(raw.successes, ids, 1, MAX_SUCCESS_VALUE, groups, false, previousRules);
        break;
      case 'sequence':
        valid = isNumericInput(raw.length, ids, 2, 20, groups, true, previousRules)
          && (raw.direction === 'ascending' || raw.direction === 'descending')
          && isNumericInput(raw.successesPerSequence, ids, 1, MAX_SUCCESS_VALUE, groups, false, previousRules)
          && (raw.selection === undefined || raw.selection === 'first-rolled' || raw.selection === 'last-rolled')
          && (raw.maxGroups === undefined || isNumericInput(raw.maxGroups, ids, 1, 500, groups, true, previousRules))
          && (raw.groupOrder === undefined || ['first-rolled', 'last-rolled', 'highest-value', 'lowest-value'].includes(String(raw.groupOrder)));
        break;
      case 'critical-outcomes':
        valid = isConditionInput(raw.criticalSuccessWhen, ids, groups, previousRules) && isConditionInput(raw.successWhen, ids, groups, previousRules)
          && isConditionInput(raw.failureWhen, ids, groups, previousRules) && isConditionInput(raw.criticalFailureWhen, ids, groups, previousRules)
          && isNumericInput(raw.criticalSuccessesPerDie, ids, 0, MAX_SUCCESS_VALUE, groups, false, previousRules)
          && isNumericInput(raw.successesPerDie, ids, 0, MAX_SUCCESS_VALUE, groups, false, previousRules)
          && isNumericInput(raw.failurePenaltyPerDie, ids, 0, MAX_SUCCESS_VALUE, groups, false, previousRules)
          && isNumericInput(raw.criticalFailurePenaltyPerDie, ids, 0, MAX_SUCCESS_VALUE, groups, false, previousRules)
          && (raw.priority === undefined || isValidOutcomePriority(raw.priority));
        break;
      case 'result-modifier': {
        const target = typeof raw.targetRuleId === 'string' ? previousRules.get(raw.targetRuleId) : undefined;
        const noDiceScope = raw.consumeDice !== true && raw.groupId === undefined && raw.dieFilter === undefined;
        const common = noDiceScope && typeof raw.targetRuleId === 'string' && RULE_ID_PATTERN.test(raw.targetRuleId)
          && Boolean(target) && target?.type !== 'result-modifier';
        if (!common) { valid = false; break; }
        const validWhen = raw.when === undefined || isConditionInput(raw.when, ids, groups, previousRules);
        if (raw.operation === 'add' || raw.operation === 'subtract' || raw.operation === 'multiply'
          || raw.operation === 'divide' || raw.operation === 'set' || raw.operation === 'minimum' || raw.operation === 'maximum') {
          valid = validWhen && isNumericInput(raw.value, ids, -MAX_TARGET, MAX_TARGET, groups, false, previousRules);
        } else if (raw.operation === 'convert-outcomes' || raw.operation === 'replace-outcomes') {
          valid = validWhen && target?.type === 'critical-outcomes'
            && DEFAULT_POST_ROLL_OUTCOME_PRIORITY.includes(raw.fromOutcome as PostRollOutcomeCategory)
            && DEFAULT_POST_ROLL_OUTCOME_PRIORITY.includes(raw.toOutcome as PostRollOutcomeCategory)
            && raw.fromOutcome !== raw.toOutcome
            && (raw.operation === 'convert-outcomes'
              ? isNumericInput(raw.count, ids, 1, 500, groups, true, previousRules)
              : (raw.count === undefined || isNumericInput(raw.count, ids, 1, 500, groups, true, previousRules)))
            && (raw.dieWhen === undefined || isConditionInput(raw.dieWhen, ids, groups, previousRules))
            && (raw.selection === undefined || ['first-rolled', 'last-rolled', 'highest-value', 'lowest-value'].includes(String(raw.selection)))
            && (raw.priority === undefined || isInt(raw.priority, -100, 100));
        } else if (raw.operation === 'protect-outcomes') {
          valid = validWhen && target?.type === 'critical-outcomes'
            && Array.isArray(raw.outcomes) && raw.outcomes.length >= 1 && raw.outcomes.length <= 4
            && raw.outcomes.every((outcome) => DEFAULT_POST_ROLL_OUTCOME_PRIORITY.includes(outcome as PostRollOutcomeCategory))
            && new Set(raw.outcomes).size === raw.outcomes.length
            && (raw.dieWhen === undefined || isConditionInput(raw.dieWhen, ids, groups, previousRules));
        } else if (raw.operation === 'cancel-result') {
          valid = validWhen;
        }
        break;
      }
      default:
        return false;
    }
    if (!valid) return false;
    // Only results from earlier rules can be referenced. This guarantees an acyclic pipeline.
    ids.add(raw.id);
    previousRules.set(raw.id, raw);
  }
  return true;
}

const MAX_POST_ROLL_PRESETS = 30;
const POST_ROLL_PRESET_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Safely normalizes reusable rule presets stored in a Forge layout sidecar. */
export function normalizePostRollRulePresets(value: unknown): PostRollRulePreset[] {
  if (!Array.isArray(value)) return [];
  const result: PostRollRulePreset[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const raw of value) {
    if (result.length >= MAX_POST_ROLL_PRESETS || !isRecord(raw)) continue;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 48) : '';
    const normalizedName = name.toLocaleLowerCase();
    const groups = raw.groups === undefined ? [] : raw.groups;
    if (!POST_ROLL_PRESET_ID.test(id) || ids.has(id) || !name || names.has(normalizedName) || !isPostRollDieGroups(groups)
      || !isPostRollRules(raw.rules, groups) || raw.rules.length === 0) continue;
    ids.add(id);
    names.add(normalizedName);
    result.push({ id, name, rules: JSON.parse(JSON.stringify(raw.rules)) as PostRollRule[], ...(groups.length ? { groups: JSON.parse(JSON.stringify(groups)) as PostRollDieGroupDefinition[] } : {}) });
  }
  return result;
}

export function clonePostRollRules(rules: readonly PostRollRule[], groups: readonly PostRollDieGroupDefinition[] = []): PostRollRule[] {
  if (!isPostRollRules(rules, groups)) throw new Error('The post-roll rules are invalid.');
  return JSON.parse(JSON.stringify(rules)) as PostRollRule[];
}

type PostRollNumericExpressionResolver = (expression: string) => number | null;

function resolveNumericInput(
  input: PostRollNumericInput,
  previousResults: ReadonlyMap<string, number>,
  min: number,
  max: number,
  resolveExpression?: PostRollNumericExpressionResolver,
): number | null {
  const value = typeof input === 'number' ? input
    : 'ruleResult' in input ? previousResults.get(input.ruleResult)
      : resolveExpression?.(input.expression) ?? null;
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    && Math.abs(value) <= POST_ROLL_EXPRESSION_MAX_VALUE ? value : null;
}

function meetsComparison(
  value: number,
  condition: PostRollComparison,
  previousResults: ReadonlyMap<string, number>,
  resolveExpression?: PostRollNumericExpressionResolver,
): boolean {
  const target = resolveNumericInput(condition.value, previousResults, -MAX_TARGET, MAX_TARGET, resolveExpression);
  if (target === null) return false;
  switch (condition.operator) {
    case '=': return value === target;
    case '<': return value < target;
    case '<=': return value <= target;
    case '>': return value > target;
    case '>=': return value >= target;
  }
}

function meets(value: number, condition: PostRollConditionInput, previousResults: ReadonlyMap<string, number>, resolveExpression?: PostRollNumericExpressionResolver): boolean {
  if ('operator' in condition) return meetsComparison(value, condition, previousResults, resolveExpression);
  const tests = condition.conditions.map((comparison) => meetsComparison(value, comparison, previousResults, resolveExpression));
  return condition.join === 'all' ? tests.every(Boolean) : tests.some(Boolean);
}

function eligibleDice(rolls: readonly RolledDie[]): IndexedDie[] {
  return rolls.flatMap((die, index) => Number.isFinite(die.value)
    && die.rerolled !== true && die.dropped !== true && die.negative !== true
    ? [{ die, index }] : []);
}

function applyPostRollDieFilter(dice: readonly IndexedDie[], filter?: PostRollDieFilter): IndexedDie[] {
  if (!filter) return [...dice];
  const matchesText = (list: readonly string[] | undefined, candidates: Array<string | undefined>): boolean =>
    list === undefined || list.some((entry) => candidates.some((candidate) => candidate?.toLocaleLowerCase() === entry.toLocaleLowerCase()));
  return dice.filter(({ die }) =>
    (filter.minValue === undefined || die.value >= filter.minValue)
    && (filter.maxValue === undefined || die.value <= filter.maxValue)
    && (filter.dieSides === undefined || filter.dieSides.includes(die.max))
    && matchesText(filter.dieNames, [die.name, die.die])
    && matchesText(filter.dieLabels, [die.label]));
}

/** Finds disjoint target-sum groups with memoization, branch bounds and a hard node budget. */
function findSumCombinationGroups(
  dice: readonly IndexedDie[],
  target: number,
  selection: PostRollCombinationSelection = 'max-groups',
  searchBudget = DEFAULT_SUM_SEARCH_BUDGET,
): { groups: number[][]; searchStats: PostRollSearchStats } {
  const memo = new Map<string, number[][]>();
  let visited = 0;
  let limitReached = false;
  const tick = (): boolean => {
    if (visited >= searchBudget) {
      limitReached = true;
      return false;
    }
    visited += 1;
    return true;
  };
  const usesGroupCountOnly = selection === 'max-groups';

  const solve = (input: readonly IndexedDie[]): number[][] => {
    if (limitReached) return [];
    const items = input.filter((item) => Number.isFinite(item.die.value) && item.die.value > 0 && item.die.value <= target)
      .slice().sort((a, b) => b.die.value - a.die.value || a.index - b.index);
    const values = items.map((item) => item.die.value);
    const suffixSums = new Array<number>(values.length + 1).fill(0);
    for (let index = values.length - 1; index >= 0; index -= 1) suffixSums[index] = suffixSums[index + 1]! + values[index]!;
    const total = suffixSums[0]!;
    const upperBound = Math.floor(total / target);
    if (upperBound === 0 || (items.length < 2 && items[0]?.die.value !== target)) return [];
    const key = values.join(',');
    const cached = memo.get(key);
    if (cached) return cached.map((group) => [...group]);
    if (!tick()) return [];

    // First branch: leave the largest die unused. The recursive state is canonicalized
    // by its sorted value multiset, so duplicate dice do not multiply memo entries.
    let best = solve(items.slice(1)).map((group) => group.map((position) => position + 1));
    // floor(total / target) is a mathematical upper bound. For the default objective,
    // reaching it proves optimality and lets large, regular pools stop early.
    if (!(usesGroupCountOnly && best.length >= upperBound) && !limitReached) {
      const selected = [0];
      const enumerate = (start: number, remaining: number): void => {
        if (limitReached || suffixSums[start]! < remaining) return;
        if (remaining === 0) {
          const selectedSet = new Set(selected);
          const leftoverPositions = items.map((_, index) => index).filter((index) => !selectedSet.has(index));
          const tail = solve(leftoverPositions.map((position) => items[position]!));
          const candidate = [selected.slice(), ...tail.map((group) => group.map((position) => leftoverPositions[position]!))];
          const usedPositions = (groups: number[][]): number[] => [...new Set(groups.flat())].sort((a, b) => a - b);
          const candidatePositions = usedPositions(candidate);
          const bestPositions = usedPositions(best);
          let better = candidate.length > best.length;
          if (candidate.length === best.length) {
            if (selection === 'fewest-dice' && candidatePositions.length !== bestPositions.length) better = candidatePositions.length < bestPositions.length;
            else if (selection === 'most-dice' && candidatePositions.length !== bestPositions.length) better = candidatePositions.length > bestPositions.length;
            else if (selection === 'highest-values' || selection === 'lowest-values') {
              const direction = selection === 'highest-values' ? -1 : 1;
              const a = candidatePositions.map((position) => values[position]!).sort((left, right) => direction * (left - right));
              const b = bestPositions.map((position) => values[position]!).sort((left, right) => direction * (left - right));
              for (let compareIndex = 0; compareIndex < Math.min(a.length, b.length); compareIndex += 1) {
                if (a[compareIndex] !== b[compareIndex]) {
                  better = selection === 'highest-values' ? a[compareIndex]! > b[compareIndex]! : a[compareIndex]! < b[compareIndex]!;
                  break;
                }
              }
            }
          }
          if (better) best = candidate;
          return;
        }
        let previousValue = -1;
        for (let index = start; index < items.length; index += 1) {
          if (limitReached) return;
          if (suffixSums[index]! < remaining) break;
          const value = values[index]!;
          if (value === previousValue || value > remaining) continue;
          previousValue = value;
          if (!tick()) return;
          selected.push(index);
          enumerate(index + 1, remaining - value);
          selected.pop();
          if (usesGroupCountOnly && best.length >= upperBound) return;
        }
      };
      if (values.length && values[0]! <= target) enumerate(1, target - values[0]!);
    }
    if (!limitReached || (usesGroupCountOnly && best.length >= upperBound)) {
      memo.set(key, best.map((group) => [...group]));
    }
    return best;
  };

  const sorted = dice.filter((item) => item.die.value > 0 && item.die.value <= target)
    .slice().sort((a, b) => b.die.value - a.die.value || a.index - b.index);
  const groups = solve(sorted).map((group) => group.map((position) => sorted[position]!.index));
  const maximumGroups = Math.floor(sorted.reduce((sum, item) => sum + item.die.value, 0) / target);
  const optimal = !limitReached || (usesGroupCountOnly && groups.length >= maximumGroups);
  return { groups, searchStats: { nodes: visited, budget: searchBudget, optimal } };
}

function findSequenceGroups(dice: readonly IndexedDie[], length: number, direction: 'ascending' | 'descending', selection: PostRollGroupSelection = 'first-rolled'): number[][] {
  const buckets = new Map<number, number[]>();
  for (const item of dice) {
    const bucket = buckets.get(item.die.value) ?? [];
    bucket.push(item.index);
    buckets.set(item.die.value, bucket);
  }
  for (const indexes of buckets.values()) indexes.sort((a, b) => selection === 'first-rolled' ? a - b : b - a);
  const keys = [...buckets.keys()].sort((a, b) => direction === 'ascending' ? a - b : b - a);
  const groups: number[][] = [];
  for (const start of keys) {
    const firstBucket = buckets.get(start)!;
    while (firstBucket.length > 0) {
      const sequenceValues = Array.from({ length }, (_, index) => start + (direction === 'ascending' ? index : -index));
      if (!sequenceValues.every((value) => (buckets.get(value)?.length ?? 0) > 0)) {
        firstBucket.length = 0;
        break;
      }
      groups.push(sequenceValues.map((value) => buckets.get(value)!.shift()!));
    }
  }
  return groups;
}

function orderPostRollGroups(
  groups: readonly number[][],
  dice: readonly IndexedDie[],
  order: PostRollGroupOrder = 'first-rolled',
): number[][] {
  const byIndex = new Map(dice.map((item) => [item.index, item] as const));
  const metric = (group: readonly number[]): number[] => group
    .map((index) => byIndex.get(index)?.die.value)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return groups.map((group) => [...group]).sort((left, right) => {
    const leftValues = metric(left);
    const rightValues = metric(right);
    const leftFirst = Math.min(...left);
    const rightFirst = Math.min(...right);
    const leftLast = Math.max(...left);
    const rightLast = Math.max(...right);
    if (order === 'last-rolled') return rightLast - leftLast || rightFirst - leftFirst;
    if (order === 'highest-value') return Math.max(...rightValues) - Math.max(...leftValues) || leftFirst - rightFirst;
    if (order === 'lowest-value') return Math.min(...leftValues) - Math.min(...rightValues) || leftFirst - rightFirst;
    return leftFirst - rightFirst || leftLast - rightLast;
  });
}

function limitPostRollGroups(groups: readonly number[][], maxGroups?: number): number[][] {
  return groups.slice(0, maxGroups === undefined ? groups.length : Math.max(0, maxGroups)).map((group) => [...group]);
}

/** Evaluates rules as an ordered pipeline. A rule may consume dice and later rules may reference its result. */
export function evaluatePostRollRules(rolls: readonly RolledDie[], rules: readonly PostRollRule[], groups: readonly PostRollDieGroupDefinition[] = [], fieldValues: Readonly<Record<string, number>> = {}): PostRollEvaluation {
  if (rules.length > MAX_RULES || !isPostRollDieGroups(groups) || !isPostRollRules(rules, groups)) throw new Error('The post-roll rules or dice groups are invalid.');
  const groupById = new Map(groups.map((group) => [group.id, group] as const));
  const fieldValueMap = new Map(Object.entries(fieldValues).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])));
  let available = eligibleDice(rolls);
  const diceCount = available.length;
  const details: PostRollRuleResult[] = [];
  const previousResults = new Map<string, number>();
  let netSuccesses = 0;
  let totalConsumed = 0;

  for (const rule of rules) {
    const inputDice = available.length;
    const group = rule.groupId ? groupById.get(rule.groupId) : undefined;
    const groupEvaluationCache = new Map<string, { filterIds: Set<number>; sourceIds: Set<number>; conditionIds: Set<number>; expressionIds: Set<number>; memberIds: Set<number> }>();
    const detailById = new Map(details.map((detail) => [detail.id, detail] as const));
    let resolveNumericExpression: PostRollNumericExpressionResolver = () => null;

    const sourceClauseMatches = (clause: PostRollDieGroupSourceClause, index: number): boolean => {
      const sourceRuleResult = detailById.get(clause.ruleId);
      if (!sourceRuleResult) return false;
      const selected = new Set(sourceRuleResult.selectedDiceIndices ?? []);
      const scoped = new Set(sourceRuleResult.scopeDiceIndices ?? []);
      switch (clause.mode) {
        case 'selected': return selected.has(index);
        case 'not-selected': return scoped.has(index) && !selected.has(index);
        case 'die-outcome': {
          const trace = sourceRuleResult.dieTrace?.find((item) => item.dieIndex === index);
          return trace !== undefined && clause.outcomes!.includes(trace.outcome);
        }
        case 'rule-result':
          return scoped.has(index) && clause.condition !== undefined
            && meetsComparison(sourceRuleResult.successes, clause.condition, previousResults, resolveNumericExpression);
      }
    };

    const evaluateGroupMembership = (groupId: string): { filterIds: Set<number>; sourceIds: Set<number>; conditionIds: Set<number>; expressionIds: Set<number>; memberIds: Set<number> } => {
      const cached = groupEvaluationCache.get(groupId);
      if (cached) return cached;
      const targetGroup = groupById.get(groupId);
      if (!targetGroup) {
        const empty = { filterIds: new Set<number>(), sourceIds: new Set<number>(), conditionIds: new Set<number>(), expressionIds: new Set<number>(), memberIds: new Set<number>() };
        groupEvaluationCache.set(groupId, empty);
        return empty;
      }
      const filtered = applyPostRollDieFilter(available, targetGroup.filter);
      const filterIds = new Set(filtered.map((item) => item.index));
      const sourced = targetGroup.source
        ? filtered.filter((item) => evaluateSourceExpression(targetGroup.source!, item.index))
        : filtered;
      const sourceIds = new Set(sourced.map((item) => item.index));
      const conditionDice = targetGroup.resultCondition === undefined
        ? sourced
        : sourced.filter((item) => meets(item.die.value, targetGroup.resultCondition!, previousResults, resolveNumericExpression));
      const conditionIds = new Set(conditionDice.map((item) => item.index));
      const expressionDice = targetGroup.expression === undefined
        ? conditionDice
        : conditionDice.filter((item) => evaluatePostRollExpression(targetGroup.expression!, {
          die: item.die, dieIndex: item.index, ruleResults: detailById, fieldValues: fieldValueMap, allowPerDie: true,
          dieByIndex: (index) => available.find((candidate) => candidate.index === index)?.die,
          groupValues: (referencedGroupId) => {
            const referenced = evaluateGroupMembership(referencedGroupId);
            const members = available.filter((candidate) => referenced.memberIds.has(candidate.index));
            return { indices: members.map((candidate) => candidate.index), values: members.map((candidate) => candidate.die.value) };
          },
        }) === true);
      const expressionIds = new Set(expressionDice.map((item) => item.index));
      const result = { filterIds, sourceIds, conditionIds, expressionIds, memberIds: new Set(expressionDice.map((item) => item.index)) };
      groupEvaluationCache.set(groupId, result);
      return result;
    };

    function evaluateSourceExpression(expression: PostRollDieGroupSourceExpression, index: number): boolean {
      if ('ruleId' in expression) return sourceClauseMatches(expression, index);
      if ('groupId' in expression) return evaluateGroupMembership(expression.groupId).memberIds.has(index);
      const matches = expression.clauses.map((clause) => evaluateSourceExpression(clause, index));
      return expression.join === 'any' ? matches.some(Boolean) : matches.every(Boolean);
    }

    resolveNumericExpression = (expression: string): number | null => {
      const result = evaluatePostRollExpression(expression, {
        ruleResults: detailById, fieldValues: fieldValueMap,
        allowPerDie: false,
        groupValues: (referencedGroupId) => {
          const referenced = evaluateGroupMembership(referencedGroupId);
          const members = available.filter((candidate) => referenced.memberIds.has(candidate.index));
          return { indices: members.map((candidate) => candidate.index), values: members.map((candidate) => candidate.die.value) };
        },
      });
      return typeof result === 'number' && Number.isFinite(result) ? result : null;
    };

    const groupEvaluation = group ? evaluateGroupMembership(group.id) : undefined;
    const groupFilterDice = group
      ? available.filter((item) => groupEvaluation!.filterIds.has(item.index))
      : [...available];
    const groupFilterIndexSet = new Set(groupFilterDice.map((item) => item.index));
    const groupSourceDice = group
      ? groupFilterDice.filter((item) => groupEvaluation!.sourceIds.has(item.index))
      : groupFilterDice;
    const groupSourceIndexSet = new Set(groupSourceDice.map((item) => item.index));
    const groupConditionIndexSet = new Set((group ? available.filter((item) => groupEvaluation!.conditionIds.has(item.index)) : groupSourceDice).map((item) => item.index));
    const groupExpressionIndexSet = new Set((group ? available.filter((item) => groupEvaluation!.expressionIds.has(item.index)) : groupSourceDice).map((item) => item.index));
    // Dynamic group membership can combine prior-rule provenance, numeric conditions and expressions.
    const groupDice = group
      ? groupSourceDice.filter((item) => groupEvaluation!.memberIds.has(item.index))
      : groupSourceDice;
    const groupIndexSet = new Set(groupDice.map((item) => item.index));
    const ruleDice = applyPostRollDieFilter(groupDice, rule.dieFilter);
    const filteredOutDiceIndices = available.filter((item) => !ruleDice.some((candidate) => candidate.index === item.index)).map((item) => item.index);
    const filteredIndexSet = new Set(filteredOutDiceIndices);
    const dieTraceByIndex = new Map<number, PostRollDieTrace>();
    for (const item of available) {
      const filtered = filteredIndexSet.has(item.index);
      dieTraceByIndex.set(item.index, {
        dieIndex: item.index,
        outcome: filtered
          ? (group && !groupFilterIndexSet.has(item.index) ? 'group-excluded'
            : group?.source && !groupSourceIndexSet.has(item.index) ? 'group-source-excluded'
              : group?.resultCondition && !groupConditionIndexSet.has(item.index) ? 'group-condition-excluded'
                : group?.expression && !groupExpressionIndexSet.has(item.index) ? 'group-expression-excluded' : 'filtered-out')
          : 'not-selected',
        reason: filtered ? (group && !groupFilterIndexSet.has(item.index)
          ? `Not a member of group ${group.name}`
          : group?.source && !groupSourceIndexSet.has(item.index)
            ? `Did not match the group's ${'clauses' in group.source ? group.source.join.toUpperCase() : 'AND'} membership sources`
            : group?.resultCondition && !groupConditionIndexSet.has(item.index)
              ? `Die result ${item.die.value} did not match the group's dynamic result condition`
              : group?.expression && !groupExpressionIndexSet.has(item.index)
                ? 'Did not satisfy the group membership expression' : 'Excluded by this rule filter') : 'Not selected by this rule',
        consumed: false,
      });
    }
    const setTrace = (index: number, outcome: PostRollDieOutcome, reason: string, groupIndex?: number): void => {
      const previous = dieTraceByIndex.get(index);
      if (!previous) return;
      dieTraceByIndex.set(index, {
        ...previous, outcome, reason: reason.slice(0, 160),
        ...(groupIndex === undefined ? {} : { groupIndex }),
      });
    };
    const values = ruleDice.map((item) => item.die.value);
    const consumedIndexes = new Set<number>();
    const selectedIndexes = new Set<number>();
    const groups: number[][] = [];
    let successes = 0;
    let detail = '';
    let criticalOutcomeCounts: { criticalSuccessDice: number; normalSuccessDice: number; failureDice: number; criticalFailureDice: number } | undefined;
    let criticalOutcomeValues: Record<PostRollOutcomeCategory, number> | undefined;
    let skipReason: string | null = null;
    let searchStats: PostRollSearchStats | undefined;
    const read = (input: PostRollNumericInput, min: number, max: number, label: string, integer = false): number | null => {
      const value = resolveNumericInput(input, previousResults, min, max, resolveNumericExpression);
      if (value === null || (integer && !Number.isSafeInteger(value))) {
        skipReason = `${label} could not resolve to a ${integer ? 'whole number' : 'number'} between ${min} and ${max}`;
        return null;
      }
      return value;
    };

    switch (rule.type) {
      case 'result-modifier': {
        const target = detailById.get(rule.targetRuleId);
        if (!target) { skipReason = 'Target rule is not available'; break; }
        const before = target.successes;
        let after: number | null = null;
        let changeDetail = '';
        if (target.cancelled) {
          skipReason = 'Target result was already cancelled';
          break;
        }
        if (rule.when && !meets(before, rule.when, previousResults, resolveNumericExpression)) {
          skipReason = `Condition not met for target result ${before}`;
          break;
        }
        if (rule.operation === 'cancel-result') {
          after = 0;
          changeDetail = 'Cancelled the target result';
        } else if (rule.operation === 'protect-outcomes') {
          if (target.type !== 'critical-outcomes' || !target.outcomeValues) {
            skipReason = 'Outcome protection requires a critical-outcomes target';
            break;
          }
          const rollByIndex = new Map(rolls.map((die, index) => [index, die] as const));
          const protectedTraces = target.dieTrace.filter((trace) => rule.outcomes.includes(trace.outcome as PostRollOutcomeCategory)
            && (!rule.dieWhen || meets(rollByIndex.get(trace.dieIndex)?.value ?? Number.NaN, rule.dieWhen, previousResults, resolveNumericExpression))
            && !trace.classificationProtected);
          if (!protectedTraces.length) {
            skipReason = 'No matching unprotected classifications were found';
            break;
          }
          const protectedIndexes = new Set(protectedTraces.map((trace) => trace.dieIndex));
          target.dieTrace = target.dieTrace.map((trace) => protectedIndexes.has(trace.dieIndex)
            ? { ...trace, classificationProtected: true, reason: `Protected from later classification changes by ${rule.id}`.slice(0, 160) }
            : trace);
          after = before;
          changeDetail = `Protected ${protectedTraces.length} ${protectedTraces.length === 1 ? 'die' : 'dice'} from later classification changes`;
        } else if (rule.operation === 'convert-outcomes' || rule.operation === 'replace-outcomes') {
          if (target.type !== 'critical-outcomes' || !target.outcomeValues) {
            skipReason = 'Outcome replacement requires a critical-outcomes target';
            break;
          }
          const count = rule.operation === 'convert-outcomes'
            ? read(rule.count!, 1, 500, 'Conversion count', true)
            : rule.count === undefined ? null : read(rule.count, 1, 500, 'Replacement count', true);
          if (rule.operation === 'convert-outcomes' && count === null) break;
          if (rule.operation === 'replace-outcomes' && rule.count !== undefined && count === null) break;
          const rollByIndex = new Map(rolls.map((die, index) => [index, die] as const));
          const priority = rule.priority ?? 0;
          const matching = target.dieTrace.filter((trace) => {
            const currentlyMatches = trace.outcome === rule.fromOutcome;
            const originalMatchesForOverride = (trace.baseOutcome ?? trace.outcome) === rule.fromOutcome;
            return (currentlyMatches || originalMatchesForOverride)
              && (!rule.dieWhen || meets(rollByIndex.get(trace.dieIndex)?.value ?? Number.NaN, rule.dieWhen, previousResults, resolveNumericExpression));
          });
          const eligible = matching.filter((trace) => !trace.classificationProtected
            && (trace.outcome === rule.fromOutcome
              ? priority >= (trace.classificationPriority ?? -101)
              : priority > (trace.classificationPriority ?? -101)));
          const orderedCandidates = [...eligible].sort((left, right) => {
            if (rule.selection === 'last-rolled') return right.dieIndex - left.dieIndex;
            if (rule.selection === 'highest-value') return (rollByIndex.get(right.dieIndex)?.value ?? -Infinity) - (rollByIndex.get(left.dieIndex)?.value ?? -Infinity) || left.dieIndex - right.dieIndex;
            if (rule.selection === 'lowest-value') return (rollByIndex.get(left.dieIndex)?.value ?? Infinity) - (rollByIndex.get(right.dieIndex)?.value ?? Infinity) || left.dieIndex - right.dieIndex;
            return left.dieIndex - right.dieIndex;
          });
          const limit = count ?? orderedCandidates.length;
          const selected = orderedCandidates.slice(0, limit);
          if (!selected.length) {
            if (!matching.length) skipReason = `No dice currently classified as ${rule.fromOutcome}`;
            else if (matching.every((trace) => trace.classificationProtected)) skipReason = `All matching ${rule.fromOutcome} dice are protected`;
            else skipReason = `A higher or equal classification priority already changed every matching die`;
          } else {
            const selectedIndexesForChange = new Set(selected.map((trace) => trace.dieIndex));
            target.dieTrace = target.dieTrace.map((trace) => {
              if (!selectedIndexesForChange.has(trace.dieIndex)) return trace;
              const message = `Changed from ${rule.fromOutcome} to ${rule.toOutcome} by ${rule.id} (priority ${priority})`;
              return { ...trace, outcome: rule.toOutcome, classificationPriority: priority, reason: message.slice(0, 160) };
            });
            const counts: Record<PostRollOutcomeCategory, number> = {
              'critical-success': 0, 'critical-failure': 0, success: 0, failure: 0,
            };
            for (const trace of target.dieTrace) {
              if (trace.outcome in counts) counts[trace.outcome as PostRollOutcomeCategory] += 1;
            }
            target.criticalSuccessDice = counts['critical-success'];
            target.normalSuccessDice = counts.success;
            target.failureDice = counts.failure;
            target.criticalFailureDice = counts['critical-failure'];
            const categoryOrder: PostRollOutcomeCategory[] = ['critical-success', 'success', 'failure', 'critical-failure'];
            target.groups = categoryOrder.map((category) => target.dieTrace
              .filter((trace) => trace.outcome === category).map((trace) => trace.dieIndex)).filter((indices) => indices.length > 0);
            after = categoryOrder.reduce((total, category) => total + counts[category] * target.outcomeValues![category], 0);
            target.detail = `${counts['critical-success']} critical successes, ${counts.success} successes, ${counts.failure} failures, ${counts['critical-failure']} critical failures`;
            const verb = rule.operation === 'replace-outcomes' ? 'Replaced' : 'Converted';
            changeDetail = `${verb} ${selected.length} ${rule.fromOutcome} ${selected.length === 1 ? 'die' : 'dice'} with ${rule.toOutcome}`
              + (count !== null && selected.length < count ? ` (${count - selected.length} unavailable or blocked)` : '')
              + ` at priority ${priority}`;
          }
        } else {
          if (!('value' in rule)) { skipReason = 'Unsupported result modifier operation'; break; }
          const operand = read(rule.value, -MAX_TARGET, MAX_TARGET, 'Modifier value');
          if (operand !== null) {
            if (rule.operation === 'divide' && operand === 0) skipReason = 'Division by zero is not allowed';
            else {
              const calculated = rule.operation === 'add' ? before + operand
                : rule.operation === 'subtract' ? before - operand
                  : rule.operation === 'multiply' ? before * operand
                    : rule.operation === 'divide' ? before / operand
                      : rule.operation === 'minimum' ? Math.max(before, operand)
                        : rule.operation === 'maximum' ? Math.min(before, operand) : operand;
              after = Number.isFinite(calculated) && Math.abs(calculated) <= 10_000_000
                ? Math.round(calculated * 1_000_000) / 1_000_000 : null;
              if (after === null) skipReason = 'Modified result is outside the supported range';
              else changeDetail = rule.operation === 'minimum' ? `minimum ${operand}` : rule.operation === 'maximum' ? `maximum ${operand}` : `${rule.operation} ${operand}`;
            }
          }
        }
        if (after !== null && !skipReason) {
          const delta = Math.round((after - before) * 1_000_000) / 1_000_000;
          target.baseSuccesses ??= before;
          const targetDetail = `${target.id}: ${before} → ${after}; ${changeDetail} (${rule.id})`;
          target.modifications = [...(target.modifications ?? []), {
            ruleId: rule.id, operation: rule.operation, before, after, detail: targetDetail.slice(0, 160),
          }];
          target.successes = after;
          if (rule.operation === 'cancel-result') target.cancelled = true;
          if (rule.operation === 'cancel-result') target.detail = 'Result cancelled';
          previousResults.set(target.id, after);
          successes = delta;
          detail = `Modified rule ${target.id}: ${before} → ${after}; ${changeDetail}`;
        }
        break;
      }
      case 'success-count': {
        const perDie = read(rule.successesPerDie, 1, MAX_SUCCESS_VALUE, 'Successes per die');
        if (perDie !== null) {
          const matched = ruleDice.filter((item) => meets(item.die.value, rule.when, previousResults, resolveNumericExpression));
          const matchedSet = new Set(matched.map((item) => item.index));
          successes = matched.length * perDie;
          if (matched.length) groups.push(matched.map((item) => item.index));
          for (const item of ruleDice) {
            const didMatch = matchedSet.has(item.index);
            setTrace(item.index, didMatch ? 'matched' : 'not-matched', didMatch ? 'Matched the success condition' : 'Did not match the success condition');
          }
          for (const item of matched) { selectedIndexes.add(item.index); if (rule.consumeDice) consumedIndexes.add(item.index); }
          detail = `${matched.length} dice matched the configured condition`;
        }
        break;
      }
      case 'cancel-successes': {
        const perSuccess = read(rule.successesPerSuccess, 1, MAX_SUCCESS_VALUE, 'Successes per success die');
        const perFailure = read(rule.cancelsPerFailure, 1, MAX_SUCCESS_VALUE, 'Cancellation per failure die');
        if (perSuccess !== null && perFailure !== null) {
          const successDice = ruleDice.filter((item) => meets(item.die.value, rule.successWhen, previousResults, resolveNumericExpression));
          const failureDice = ruleDice.filter((item) => meets(item.die.value, rule.failureWhen, previousResults, resolveNumericExpression));
          const successSet = new Set(successDice.map((item) => item.index));
          const failureSet = new Set(failureDice.map((item) => item.index));
          successes = successDice.length * perSuccess - failureDice.length * perFailure;
          if (successDice.length) groups.push(successDice.map((item) => item.index));
          if (failureDice.length) groups.push(failureDice.map((item) => item.index));
          for (const item of ruleDice) {
            const isSuccess = successSet.has(item.index);
            const isFailure = failureSet.has(item.index);
            setTrace(item.index, isSuccess && isFailure ? 'success-and-failure' : isSuccess ? 'success' : isFailure ? 'failure' : 'neutral',
              isSuccess && isFailure ? 'Matched both success and failure conditions' : isSuccess ? 'Matched the success condition' : isFailure ? 'Matched the failure condition' : 'Matched neither condition');
          }
          for (const item of [...successDice, ...failureDice]) { selectedIndexes.add(item.index); if (rule.consumeDice) consumedIndexes.add(item.index); }
          detail = `${successDice.length} successes, ${failureDice.length} failures`;
        }
        break;
      }
      case 'matching-sets': {
        const matchSize = read(rule.matchSize, 2, 20, 'Dice per set', true);
        const face = rule.face === null ? null : read(rule.face, 1, MAX_TARGET, 'Matching face', true);
        const perSet = read(rule.successesPerSet, 1, MAX_SUCCESS_VALUE, 'Successes per set');
        if (matchSize !== null && (rule.face === null || face !== null) && perSet !== null) {
          const buckets = new Map<number, IndexedDie[]>();
          for (const item of ruleDice) {
            const value = item.die.value;
            if (face !== null && value !== face) continue;
            const bucket = buckets.get(value) ?? [];
            bucket.push(item);
            buckets.set(value, bucket);
          }
          const candidateGroups: number[][] = [];
          for (const bucket of buckets.values()) {
            bucket.sort((a, b) => rule.selection === 'last-rolled' ? b.index - a.index : a.index - b.index);
            const completeSets = Math.floor(bucket.length / matchSize);
            for (let setIndex = 0; setIndex < completeSets; setIndex += 1) {
              candidateGroups.push(bucket.slice(setIndex * matchSize, (setIndex + 1) * matchSize).map((item) => item.index));
            }
          }
          const orderedGroups = orderPostRollGroups(candidateGroups, ruleDice, rule.groupOrder ?? 'first-rolled');
          const maxGroups = rule.maxGroups === undefined ? undefined : read(rule.maxGroups, 1, 500, 'Maximum groups', true);
          const selectedGroups = maxGroups === null ? [] : limitPostRollGroups(orderedGroups, maxGroups);
          const selectedGroupIndexes = new Set(selectedGroups.flat());
          for (const item of ruleDice) setTrace(item.index, selectedGroupIndexes.has(item.index) ? 'grouped' : 'not-grouped', selectedGroupIndexes.has(item.index) ? 'Placed in a selected matching set' : 'Not part of a selected matching set');
          for (let groupIndex = 0; groupIndex < selectedGroups.length; groupIndex += 1) {
            const indexes = selectedGroups[groupIndex]!;
            groups.push(indexes);
            for (const index of indexes) {
              selectedIndexes.add(index);
              setTrace(index, 'grouped', 'Placed in a selected matching set', groupIndex + 1);
              if (rule.consumeDice) consumedIndexes.add(index);
            }
          }
          successes = selectedGroups.length * perSet;
          detail = face === null ? `${selectedGroups.length} matching set(s) of ${matchSize}` : `${selectedGroups.length} set(s) of ${matchSize} matching ${face}`;
        }
        break;
      }
      case 'sum-combination': {
        const target = read(rule.target, 1, MAX_TARGET, 'Target sum');
        const perGroup = read(rule.successesPerGroup, 1, MAX_SUCCESS_VALUE, 'Successes per combination');
        if (target !== null && perGroup !== null) {
          const search = findSumCombinationGroups(
            ruleDice, target, rule.selection ?? 'max-groups', rule.searchBudget ?? DEFAULT_SUM_SEARCH_BUDGET,
          );
          searchStats = search.searchStats;
          const candidateGroups = orderPostRollGroups(search.groups, ruleDice, rule.groupOrder ?? 'first-rolled');
          const maxGroups = rule.maxGroups === undefined ? undefined : read(rule.maxGroups, 1, 500, 'Maximum groups', true);
          const combinationGroups = maxGroups === null ? [] : limitPostRollGroups(candidateGroups, maxGroups);
          const selectedGroupIndexes = new Set(combinationGroups.flat());
          for (const item of ruleDice) setTrace(item.index, selectedGroupIndexes.has(item.index) ? 'grouped' : 'not-grouped', selectedGroupIndexes.has(item.index) ? 'Placed in a selected sum combination' : 'Not part of a selected sum combination');
          successes = combinationGroups.length * perGroup;
          for (let groupIndex = 0; groupIndex < combinationGroups.length; groupIndex += 1) {
            const group = combinationGroups[groupIndex]!;
            groups.push([...group]);
            for (const index of group) {
              selectedIndexes.add(index);
              setTrace(index, 'grouped', 'Placed in a selected sum combination', groupIndex + 1);
              if (rule.consumeDice) consumedIndexes.add(index);
            }
          }
          detail = `${combinationGroups.length} disjoint combination(s) summed to ${target}`;
        }
        break;
      }
      case 'total-threshold': {
        const target = read(rule.target, 0, MAX_TARGET, 'Initial threshold');
        const step = read(rule.step, 1, MAX_TARGET, 'Raise step');
        const perStep = read(rule.successesPerStep, 1, MAX_SUCCESS_VALUE, 'Successes per threshold');
        if (target !== null && step !== null && perStep !== null) {
          const total = values.reduce((sum, value) => sum + value, 0);
          const steps = total < target ? 0 : 1 + Math.floor((total - target) / step);
          successes = steps * perStep;
          // Every considered die contributes to the aggregate total, even if the target is not reached.
          const indexes = ruleDice.map((item) => item.index);
          if (indexes.length) groups.push(indexes);
          for (const item of ruleDice) {
            setTrace(item.index, steps > 0 ? 'selected' : 'below-threshold', steps > 0 ? `Contributed to total ${total}, which reached the threshold` : `Contributed to total ${total}, below threshold ${target}`);
            if (steps > 0) { selectedIndexes.add(item.index); if (rule.consumeDice) consumedIndexes.add(item.index); }
          }
          detail = `Dice total ${total}; threshold ${target}, step ${step}`;
        }
        break;
      }
      case 'highest-lowest': {
        const reward = read(rule.successes, 1, MAX_SUCCESS_VALUE, 'Successes');
        if (reward !== null) {
          if (ruleDice.length > 0) {
            const picked = rule.pick === 'highest'
              ? ruleDice.reduce((best, item) => item.die.value > best.die.value ? item : best)
              : ruleDice.reduce((best, item) => item.die.value < best.die.value ? item : best);
            const matches = meets(picked.die.value, rule.when, previousResults, resolveNumericExpression);
            successes = matches ? reward : 0;
            for (const item of ruleDice) setTrace(item.index, item.index === picked.index && matches ? 'selected' : 'not-selected',
              item.index === picked.index ? (matches ? `Selected ${rule.pick} die and matched its condition` : `Selected ${rule.pick} die but it did not match`) : `Not selected; ${rule.pick} die was ${picked.die.value}`);
            if (matches) {
              selectedIndexes.add(picked.index);
              groups.push([picked.index]);
              if (rule.consumeDice) consumedIndexes.add(picked.index);
            }
            detail = `${rule.pick} die was ${picked.die.value}`;
          } else detail = 'No eligible dice';
        }
        break;
      }
      case 'sequence': {
        const length = read(rule.length, 2, 20, 'Sequence length', true);
        const perSequence = read(rule.successesPerSequence, 1, MAX_SUCCESS_VALUE, 'Successes per sequence');
        if (length !== null && perSequence !== null) {
          const candidateGroups = orderPostRollGroups(
            findSequenceGroups(ruleDice, length, rule.direction, rule.selection ?? 'first-rolled'),
            ruleDice, rule.groupOrder ?? 'first-rolled',
          );
          const maxGroups = rule.maxGroups === undefined ? undefined : read(rule.maxGroups, 1, 500, 'Maximum groups', true);
          const sequenceGroups = maxGroups === null ? [] : limitPostRollGroups(candidateGroups, maxGroups);
          const selectedGroupIndexes = new Set(sequenceGroups.flat());
          for (const item of ruleDice) setTrace(item.index, selectedGroupIndexes.has(item.index) ? 'grouped' : 'not-grouped', selectedGroupIndexes.has(item.index) ? 'Placed in a selected sequence' : 'Not part of a selected sequence');
          successes = sequenceGroups.length * perSequence;
          for (let groupIndex = 0; groupIndex < sequenceGroups.length; groupIndex += 1) {
            const group = sequenceGroups[groupIndex]!;
            groups.push([...group]);
            for (const index of group) {
              selectedIndexes.add(index);
              setTrace(index, 'grouped', 'Placed in a selected sequence', groupIndex + 1);
              if (rule.consumeDice) consumedIndexes.add(index);
            }
          }
          detail = `${sequenceGroups.length} ${rule.direction} sequence(s) of ${length}`;
        }
        break;
      }
      case 'critical-outcomes': {
        const criticalSuccessValue = read(rule.criticalSuccessesPerDie, 0, MAX_SUCCESS_VALUE, 'Critical successes per die');
        const successValue = read(rule.successesPerDie, 0, MAX_SUCCESS_VALUE, 'Successes per die');
        const failurePenalty = read(rule.failurePenaltyPerDie, 0, MAX_SUCCESS_VALUE, 'Failure penalty per die');
        const criticalFailurePenalty = read(rule.criticalFailurePenaltyPerDie, 0, MAX_SUCCESS_VALUE, 'Critical failure penalty per die');
        if ([criticalSuccessValue, successValue, failurePenalty, criticalFailurePenalty].every((value) => value !== null)) {
          const outcomeDice: Record<PostRollOutcomeCategory, IndexedDie[]> = {
            'critical-success': [], 'critical-failure': [], success: [], failure: [],
          };
          const predicates: Record<PostRollOutcomeCategory, (value: number) => boolean> = {
            'critical-success': (value) => meets(value, rule.criticalSuccessWhen, previousResults, resolveNumericExpression),
            'critical-failure': (value) => meets(value, rule.criticalFailureWhen, previousResults, resolveNumericExpression),
            success: (value) => meets(value, rule.successWhen, previousResults, resolveNumericExpression),
            failure: (value) => meets(value, rule.failureWhen, previousResults, resolveNumericExpression),
          };
          const priority = rule.priority ?? [...DEFAULT_POST_ROLL_OUTCOME_PRIORITY];
          for (const item of ruleDice) {
            const outcome = priority.find((category) => predicates[category](item.die.value));
            if (outcome) {
              outcomeDice[outcome].push(item);
              const reason = `Classified by the ${outcome.replace('-', ' ')} condition (priority ${priority.indexOf(outcome) + 1})`;
              setTrace(item.index, outcome, reason);
              const classifiedTrace = dieTraceByIndex.get(item.index);
              if (classifiedTrace) dieTraceByIndex.set(item.index, { ...classifiedTrace, baseOutcome: outcome, classificationPriority: -101 });
            } else setTrace(item.index, 'neutral', 'Did not match any outcome condition');
          }
          const criticalSuccessDice = outcomeDice['critical-success'];
          const criticalFailureDice = outcomeDice['critical-failure'];
          const normalSuccessDice = outcomeDice.success;
          const failureDice = outcomeDice.failure;
          const categoryGroups = [criticalSuccessDice, normalSuccessDice, failureDice, criticalFailureDice];
          for (const category of categoryGroups) {
            if (category.length) groups.push(category.map((item) => item.index));
            for (const item of category) { selectedIndexes.add(item.index); if (rule.consumeDice) consumedIndexes.add(item.index); }
          }
          successes = criticalSuccessDice.length * criticalSuccessValue! + normalSuccessDice.length * successValue!
            - failureDice.length * failurePenalty! - criticalFailureDice.length * criticalFailurePenalty!;
          criticalOutcomeCounts = {
            criticalSuccessDice: criticalSuccessDice.length,
            normalSuccessDice: normalSuccessDice.length,
            failureDice: failureDice.length,
            criticalFailureDice: criticalFailureDice.length,
          };
          criticalOutcomeValues = {
            'critical-success': criticalSuccessValue!, success: successValue!,
            failure: -failurePenalty!, 'critical-failure': -criticalFailurePenalty!,
          };
          detail = `${criticalSuccessDice.length} critical successes, ${normalSuccessDice.length} successes, ${failureDice.length} failures, ${criticalFailureDice.length} critical failures`;
        }
        break;
      }
    }
    if (skipReason) detail = `Skipped: ${skipReason}`;
    const consumedDice = rule.consumeDice && !skipReason ? consumedIndexes.size : 0;
    for (const [index, trace] of dieTraceByIndex) {
      dieTraceByIndex.set(index, { ...trace, consumed: consumedDice > 0 && consumedIndexes.has(index) });
    }
    if (consumedDice > 0) {
      const consumedSet = new Set(consumedIndexes);
      available = available.filter((item) => !consumedSet.has(item.index));
      totalConsumed += consumedDice;
    }
    netSuccesses += successes;
    previousResults.set(rule.id, successes);
    details.push({
      id: rule.id,
      type: rule.type,
      ...(group ? { groupId: group.id, groupName: group.name } : {}),
      ...(rule.type === 'result-modifier' ? { targetRuleId: rule.targetRuleId } : {}),
      scopeDiceIndices: rule.type === 'result-modifier' ? [] : ruleDice.map((item) => item.index).sort((a, b) => a - b),
      successes,
      detail: detail.slice(0, 240),
      consumedDice,
      inputDice,
      remainingDice: available.length,
      selectedDiceIndices: [...selectedIndexes].sort((a, b) => a - b),
      consumedDiceIndices: [...consumedIndexes].sort((a, b) => a - b),
      groups: groups.map((group) => [...group]),
      consideredDice: rule.type === 'result-modifier' ? 0 : ruleDice.length,
      filteredOutDiceIndices: rule.type === 'result-modifier' ? [] : filteredOutDiceIndices,
      dieTrace: rule.type === 'result-modifier' ? [] : [...dieTraceByIndex.values()].sort((a, b) => a.dieIndex - b.dieIndex),
      ...(criticalOutcomeCounts ?? {}),
      ...(criticalOutcomeValues ? { outcomeValues: criticalOutcomeValues } : {}),
      ...(searchStats ? { searchStats } : {}),
    });
  }

  return {
    successes: Math.max(0, netSuccesses),
    netSuccesses,
    rules: details,
    diceCount,
    remainingDice: available.length,
    consumedDice: totalConsumed,
  };
}
