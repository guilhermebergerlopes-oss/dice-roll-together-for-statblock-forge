export const REST_LIMITS = Object.freeze({
  buttons: 6,
  rulesPerButton: 16,
  choicesPerButton: 8,
  actionsPerChoice: 8,
  picksPerChoice: 6,
  nameLength: 100,
  actionTextLength: 400,
  formulaLength: 100,
  number: 1_000_000,
});

export type RestResourceTarget = { kind: 'resource'; field: string };
export type RestCounterTarget = { kind: 'counters'; field: string; rows: 'all' | string[] };
export type RestTarget = RestResourceTarget | RestCounterTarget;

export type RestRule =
  | { target: RestTarget; does: 'full' }
  | { target: RestTarget; does: 'amount'; formula: string; min?: number }
  | { target: RestTarget; does: 'share'; share: 0.25 | 0.5; round: 'down' | 'up'; min?: number }
  | { target: RestTarget; does: 'set'; to: number | { field: string } }
  | { target: RestTarget; does: 'spend'; from: RestTarget; each: string; most?: number };

export interface RestAction {
  id: string;
  name: string;
  text?: string;
  rules: RestRule[];
  forOthers?: true;
}

export interface RestChoice {
  id: string;
  prompt: string;
  min: number;
  max: number;
  repeat?: true;
  actions: RestAction[];
}

export interface RestButton {
  id: string;
  name: string;
  rules: RestRule[];
  choices?: RestChoice[];
}

export interface RestValidationIssue {
  path: string;
  code: string;
  message: string;
}

export interface RestChoicePick {
  choice: string;
  action: string;
  forOther?: boolean;
  /** Opaque network alias selected for a GM-authorized For Others action. */
  targetCharacterId?: string;
  /** Host-enriched display metadata; never accepted from a player request. */
  targetCharacterName?: string;
  targetPlayerName?: string;
}

export interface RestChoiceOrderEntry {
  choice: string;
  action: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isShortText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= REST_LIMITS.nameLength;
}

function isOptionalWhole(value: unknown, minimum: number): boolean {
  return value === undefined || (Number.isSafeInteger(value) && Number(value) >= minimum && Number(value) <= REST_LIMITS.number);
}

function isTarget(value: unknown): value is RestTarget {
  if (!isRecord(value) || !isShortText(value.field)) return false;
  if (value.kind === 'resource') return true;
  if (value.kind !== 'counters') return false;
  if (value.rows === 'all') return true;
  return Array.isArray(value.rows) && value.rows.every(isShortText)
    && new Set(value.rows).size === value.rows.length && value.rows.length <= REST_LIMITS.buttons;
}

function isRule(value: unknown): value is RestRule {
  if (!isRecord(value) || !isTarget(value.target) || typeof value.does !== 'string') return false;
  switch (value.does) {
    case 'full': return true;
    case 'amount':
      return typeof value.formula === 'string' && value.formula.trim().length > 0
        && value.formula.length <= REST_LIMITS.formulaLength && isOptionalWhole(value.min, 0);
    case 'share':
      return (value.share === 0.25 || value.share === 0.5)
        && (value.round === 'down' || value.round === 'up') && isOptionalWhole(value.min, 0);
    case 'set':
      return (Number.isSafeInteger(value.to) && Number(value.to) >= 0 && Number(value.to) <= REST_LIMITS.number)
        || (isRecord(value.to) && isShortText(value.to.field));
    case 'spend':
      return isTarget(value.from) && typeof value.each === 'string' && value.each.trim().length > 0
        && value.each.length <= REST_LIMITS.formulaLength && isOptionalWhole(value.most, 1);
    default: return false;
  }
}

function parseRuleArray(value: unknown, path: string, issues: RestValidationIssue[]): RestRule[] {
  if (!Array.isArray(value)) {
    issues.push({ path, code: 'rules-not-array', message: 'Rules must be an array.' });
    return [];
  }
  if (value.length > REST_LIMITS.rulesPerButton) {
    issues.push({ path, code: 'too-many-rules', message: `A maximum of ${REST_LIMITS.rulesPerButton} rules is supported.` });
  }
  return value.slice(0, REST_LIMITS.rulesPerButton).flatMap((rule, index) => {
    if (!isRule(rule)) {
      issues.push({ path: `${path}[${index}]`, code: 'invalid-rule', message: 'This recovery rule is not supported.' });
      return [];
    }
    return [structuredClone(rule)];
  });
}

/** Reads the public Rest definition shape used by Statblock Forge 0.5.12. */
export function readRestButtons(raw: unknown): { buttons: RestButton[]; issues: RestValidationIssue[] } {
  const issues: RestValidationIssue[] = [];
  if (!Array.isArray(raw)) return { buttons: [], issues };
  if (raw.length > REST_LIMITS.buttons) {
    issues.push({ path: 'recovery', code: 'too-many-buttons', message: `A maximum of ${REST_LIMITS.buttons} Rest buttons is supported.` });
  }
  const seenButtons = new Set<string>();
  const buttons: RestButton[] = [];
  raw.slice(0, REST_LIMITS.buttons).forEach((candidate, buttonIndex) => {
    const path = `recovery[${buttonIndex}]`;
    if (!isRecord(candidate) || !isShortText(candidate.id) || !isShortText(candidate.name)) {
      issues.push({ path, code: 'invalid-button', message: 'Rest button requires a stable ID and a name.' });
      return;
    }
    if (seenButtons.has(candidate.id)) {
      issues.push({ path, code: 'duplicate-button-id', message: 'Rest button IDs must be unique.' });
      return;
    }
    seenButtons.add(candidate.id);
    const rules = parseRuleArray(candidate.rules, `${path}.rules`, issues);
    const button: RestButton = { id: candidate.id, name: candidate.name.trim(), rules };
    if (Array.isArray(candidate.choices)) {
      if (candidate.choices.length > REST_LIMITS.choicesPerButton) {
        issues.push({ path: `${path}.choices`, code: 'too-many-choices', message: `A maximum of ${REST_LIMITS.choicesPerButton} choice steps is supported.` });
      }
      const choiceIds = new Set<string>();
      button.choices = candidate.choices.slice(0, REST_LIMITS.choicesPerButton).flatMap((rawChoice, choiceIndex) => {
        const choicePath = `${path}.choices[${choiceIndex}]`;
        if (!isRecord(rawChoice) || !isShortText(rawChoice.id) || !isShortText(rawChoice.prompt)
          || !Number.isInteger(rawChoice.min) || Number(rawChoice.min) < 0 || Number(rawChoice.min) > REST_LIMITS.picksPerChoice
          || !Number.isInteger(rawChoice.max) || Number(rawChoice.max) < 1 || Number(rawChoice.max) > REST_LIMITS.picksPerChoice
          || !Array.isArray(rawChoice.actions) || Number(rawChoice.min) > Number(rawChoice.max)) {
          issues.push({ path: choicePath, code: 'invalid-choice', message: 'Choice step has invalid identifiers, prompt or pick limits.' });
          return [];
        }
        if (choiceIds.has(rawChoice.id)) {
          issues.push({ path: choicePath, code: 'duplicate-choice-id', message: 'Choice IDs must be unique within a Rest button.' });
          return [];
        }
        choiceIds.add(rawChoice.id);
        if (rawChoice.actions.length === 0 || rawChoice.actions.length > REST_LIMITS.actionsPerChoice) {
          issues.push({ path: `${choicePath}.actions`, code: 'invalid-action-count', message: `A choice must contain 1 to ${REST_LIMITS.actionsPerChoice} actions.` });
          return [];
        }
        const actionIds = new Set<string>();
        const actions: RestAction[] = rawChoice.actions.flatMap((rawAction, actionIndex) => {
          const actionPath = `${choicePath}.actions[${actionIndex}]`;
          if (!isRecord(rawAction) || !isShortText(rawAction.id) || !isShortText(rawAction.name) || !Array.isArray(rawAction.rules)) {
            issues.push({ path: actionPath, code: 'invalid-action', message: 'Action requires a stable ID, name and rules array.' });
            return [];
          }
          if (actionIds.has(rawAction.id)) {
            issues.push({ path: actionPath, code: 'duplicate-action-id', message: 'Action IDs must be unique within a choice.' });
            return [];
          }
          actionIds.add(rawAction.id);
          if (rawAction.text !== undefined && (typeof rawAction.text !== 'string' || rawAction.text.length > REST_LIMITS.actionTextLength)) {
            issues.push({ path: `${actionPath}.text`, code: 'invalid-action-text', message: 'Action description is too long.' });
            return [];
          }
          return [{
            id: rawAction.id,
            name: rawAction.name.trim(),
            ...(typeof rawAction.text === 'string' && rawAction.text.trim() ? { text: rawAction.text.trim() } : {}),
            rules: parseRuleArray(rawAction.rules, `${actionPath}.rules`, issues),
            ...(rawAction.forOthers === true ? { forOthers: true as const } : {}),
          }];
        });
        const repeat = rawChoice.repeat === true;
        if (!repeat && Number(rawChoice.min) > actions.length) {
          issues.push({ path: choicePath, code: 'min-exceeds-actions', message: 'Minimum picks exceeds the number of distinct actions.' });
          return [];
        }
        return [{
          id: rawChoice.id,
          prompt: rawChoice.prompt.trim(),
          min: Number(rawChoice.min),
          max: repeat ? Number(rawChoice.max) : Math.min(Number(rawChoice.max), actions.length),
          ...(repeat ? { repeat: true as const } : {}),
          actions,
        }];
      });
      if (button.choices.length === 0) delete button.choices;
    }
    buttons.push(button);
  });
  return { buttons, issues };
}

export function validateRestChoicePicks(choices: readonly RestChoice[], picks: readonly RestChoicePick[]): boolean {
  const byId = new Map(choices.map((choice) => [choice.id, choice]));
  const selected = new Map<string, string[]>();
  for (const pick of picks) {
    const choice = byId.get(pick.choice);
    const action = choice?.actions.find((item) => item.id === pick.action);
    if (!choice || !action || (pick.forOther === true && action.forOthers !== true)) return false;
    if (pick.targetCharacterId !== undefined && (pick.forOther !== true || typeof pick.targetCharacterId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pick.targetCharacterId))) return false;
    const list = selected.get(choice.id) ?? [];
    list.push(action.id);
    selected.set(choice.id, list);
  }
  return choices.every((choice) => {
    const chosen = selected.get(choice.id) ?? [];
    if (chosen.length < choice.min || chosen.length > choice.max) return false;
    return choice.repeat === true || new Set(chosen).size === chosen.length;
  });
}

export function buildRestChoicePicks(
  choices: readonly RestChoice[],
  counts: Readonly<Record<string, Readonly<Record<string, number>>>>,
  order: readonly RestChoiceOrderEntry[],
): RestChoicePick[] {
  const remaining = new Map<string, number>();
  for (const choice of choices) {
    for (const action of choice.actions) {
      const count = counts[choice.id]?.[action.id] ?? 0;
      remaining.set(`${choice.id}\u0000${action.id}`, Number.isSafeInteger(count) && count > 0 ? count : 0);
    }
  }
  const picks: RestChoicePick[] = [];
  for (const entry of order) {
    const key = `${entry.choice}\u0000${entry.action}`;
    const left = remaining.get(key) ?? 0;
    if (left <= 0) continue;
    picks.push({ choice: entry.choice, action: entry.action });
    remaining.set(key, left - 1);
  }
  // Deterministic fallback for missing or stale order entries, matching the Forge picker contract.
  for (const choice of choices) {
    for (const action of choice.actions) {
      const key = `${choice.id}\u0000${action.id}`;
      const left = remaining.get(key) ?? 0;
      for (let index = 0; index < left; index += 1) picks.push({ choice: choice.id, action: action.id });
    }
  }
  return picks;
}
