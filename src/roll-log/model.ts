import type { RolledFormula } from '../core/formula/types.ts';

export type RollVisibility = 'public' | 'private' | 'gm-only';

export type RollLogPrimaryText =
  | { kind: 'label'; text: string }
  | { kind: 'formula'; text: string };

/** Prefer the originating Field label; expose the formula only for unlabeled rolls. */
export function getRollLogPrimaryText(entry: Pick<SharedRollLogEntry, 'label' | 'formula'>): RollLogPrimaryText {
  const label = entry.label.trim();
  return label ? { kind: 'label', text: label } : { kind: 'formula', text: entry.formula };
}

export interface SharedRollLogEntry {
  eventId: string;
  requestId: string;
  playerId: string;
  playerName: string;
  characterId: string;
  characterName: string;
  label: string;
  formula: string;
  result: RolledFormula;
  visibility: RollVisibility;
  createdAt: number;
}

const MAX_ENTRIES = 500;

/** Bounded shared event log; the GM host persists snapshots through its host-state repository. */
export class RollLogStore {
  private readonly entries: SharedRollLogEntry[] = [];
  private readonly eventIds = new Set<string>();

  add(entry: SharedRollLogEntry): boolean {
    if (this.eventIds.has(entry.eventId)) return false;
    this.entries.push(structuredClone(entry));
    this.eventIds.add(entry.eventId);
    while (this.entries.length > MAX_ENTRIES) {
      const removed = this.entries.shift();
      if (removed) this.eventIds.delete(removed.eventId);
    }
    return true;
  }

  list(): SharedRollLogEntry[] {
    return this.entries.map((entry) => structuredClone(entry));
  }

  remove(eventId: string): boolean {
    const index = this.entries.findIndex((entry) => entry.eventId === eventId);
    if (index < 0) return false;
    this.entries.splice(index, 1);
    this.eventIds.delete(eventId);
    return true;
  }

  restore(entries: readonly unknown[]): void {
    if (entries.length > MAX_ENTRIES || entries.some((entry) => !isSharedRollLogEntry(entry))) {
      throw new Error('Persisted Roll Log data is invalid or exceeds the entry limit.');
    }
    this.clear();
    for (const entry of entries) this.add(entry as SharedRollLogEntry);
  }

  clear(): void {
    this.entries.length = 0;
    this.eventIds.clear();
  }
}

export function isRollVisibility(value: unknown): value is RollVisibility {
  return value === 'public' || value === 'private' || value === 'gm-only';
}

export function isSharedRollLogEntry(value: unknown): value is SharedRollLogEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  if (typeof entry.eventId !== 'string' || typeof entry.requestId !== 'string'
    || typeof entry.playerId !== 'string' || typeof entry.playerName !== 'string'
    || typeof entry.characterId !== 'string' || typeof entry.characterName !== 'string'
    || typeof entry.label !== 'string' || typeof entry.formula !== 'string'
    || typeof entry.createdAt !== 'number' || !Number.isFinite(entry.createdAt)
    || !isRollVisibility(entry.visibility)) return false;
  if (!entry.result || typeof entry.result !== 'object' || Array.isArray(entry.result)) return false;
  const result = entry.result as Record<string, unknown>;
  if (typeof result.formula !== 'string' || typeof result.total !== 'number'
    || !Number.isFinite(result.total) || !Array.isArray(result.rolls)) return false;
  if (result.postRoll !== undefined) {
    const postRoll = result.postRoll;
    if (!postRoll || typeof postRoll !== 'object' || Array.isArray(postRoll)) return false;
    const evaluation = postRoll as Record<string, unknown>;
    const validRuleTypes = new Set([
      'success-count', 'cancel-successes', 'matching-sets', 'sum-combination',
      'total-threshold', 'highest-lowest', 'sequence', 'critical-outcomes', 'result-modifier',
    ]);
    if (!Number.isFinite(evaluation.successes) || Number(evaluation.successes) < 0 || Number(evaluation.successes) > 10_000_000
      || !Number.isFinite(evaluation.netSuccesses) || Math.abs(Number(evaluation.netSuccesses)) > 10_000_000
      || !Number.isSafeInteger(evaluation.diceCount) || Number(evaluation.diceCount) < 0 || Number(evaluation.diceCount) > 500
      || !Array.isArray(evaluation.rules) || evaluation.rules.length > 12) return false;
    if (evaluation.rules.some((rule) => !rule || typeof rule !== 'object' || Array.isArray(rule)
      || typeof (rule as Record<string, unknown>).id !== 'string'
      || !/^[A-Za-z0-9_-]{1,40}$/.test(String((rule as Record<string, unknown>).id))
      || !validRuleTypes.has(String((rule as Record<string, unknown>).type))
      || !Number.isFinite((rule as Record<string, unknown>).successes)
      || Math.abs(Number((rule as Record<string, unknown>).successes)) > 10_000_000
      || typeof (rule as Record<string, unknown>).detail !== 'string'
      || String((rule as Record<string, unknown>).detail).length > 240
      || ((rule as Record<string, unknown>).targetRuleId !== undefined
        && (typeof (rule as Record<string, unknown>).targetRuleId !== 'string'
          || !/^[A-Za-z0-9_-]{1,40}$/.test(String((rule as Record<string, unknown>).targetRuleId))))
      || ((rule as Record<string, unknown>).baseSuccesses !== undefined
        && (!Number.isFinite((rule as Record<string, unknown>).baseSuccesses)
          || Math.abs(Number((rule as Record<string, unknown>).baseSuccesses)) > 10_000_000))
      || ((rule as Record<string, unknown>).cancelled !== undefined && typeof (rule as Record<string, unknown>).cancelled !== 'boolean')
      || ((rule as Record<string, unknown>).outcomeValues !== undefined
        && (() => {
          const values = (rule as Record<string, unknown>).outcomeValues as Record<string, unknown>;
          return !values || typeof values !== 'object' || Array.isArray(values)
            || ['critical-success', 'critical-failure', 'success', 'failure'].some((key) =>
              !Number.isFinite(values[key]) || Math.abs(Number(values[key])) > 1000);
        })())
      || ((rule as Record<string, unknown>).modifications !== undefined
        && (!Array.isArray((rule as Record<string, unknown>).modifications)
          || ((rule as Record<string, unknown>).modifications as unknown[]).length > 12
          || ((rule as Record<string, unknown>).modifications as unknown[]).some((modification) => {
            if (!modification || typeof modification !== 'object' || Array.isArray(modification)) return true;
            const item = modification as Record<string, unknown>;
            return typeof item.ruleId !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(item.ruleId)
              || !['add', 'subtract', 'multiply', 'divide', 'set', 'minimum', 'maximum', 'convert-outcomes', 'replace-outcomes', 'protect-outcomes', 'cancel-result'].includes(String(item.operation))
              || !Number.isFinite(item.before) || Math.abs(Number(item.before)) > 10_000_000
              || !Number.isFinite(item.after) || Math.abs(Number(item.after)) > 10_000_000
              || typeof item.detail !== 'string' || item.detail.length > 160;
          })))
      || ((rule as Record<string, unknown>).groupId !== undefined && (typeof (rule as Record<string, unknown>).groupId !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(String((rule as Record<string, unknown>).groupId))))
      || ((rule as Record<string, unknown>).groupName !== undefined && (typeof (rule as Record<string, unknown>).groupName !== 'string' || String((rule as Record<string, unknown>).groupName).length > 40 || /[\u0000-\u001f\u007f]/.test(String((rule as Record<string, unknown>).groupName))))
      || ((rule as Record<string, unknown>).consumedDice !== undefined
        && (!Number.isSafeInteger((rule as Record<string, unknown>).consumedDice)
          || Number((rule as Record<string, unknown>).consumedDice) < 0 || Number((rule as Record<string, unknown>).consumedDice) > 500))
      || ((rule as Record<string, unknown>).inputDice !== undefined
        && (!Number.isSafeInteger((rule as Record<string, unknown>).inputDice)
          || Number((rule as Record<string, unknown>).inputDice) < 0 || Number((rule as Record<string, unknown>).inputDice) > 500))
      || ((rule as Record<string, unknown>).remainingDice !== undefined
        && (!Number.isSafeInteger((rule as Record<string, unknown>).remainingDice)
          || Number((rule as Record<string, unknown>).remainingDice) < 0 || Number((rule as Record<string, unknown>).remainingDice) > 500))
      || ((rule as Record<string, unknown>).consideredDice !== undefined
        && (!Number.isSafeInteger((rule as Record<string, unknown>).consideredDice)
          || Number((rule as Record<string, unknown>).consideredDice) < 0 || Number((rule as Record<string, unknown>).consideredDice) > 500))
      || (['selectedDiceIndices', 'consumedDiceIndices', 'filteredOutDiceIndices', 'scopeDiceIndices'].some((key) => (rule as Record<string, unknown>)[key] !== undefined
        && (!Array.isArray((rule as Record<string, unknown>)[key])
          || ((rule as Record<string, unknown>)[key] as unknown[]).length > result.rolls.length
          || ((rule as Record<string, unknown>)[key] as unknown[]).some((index) => !Number.isSafeInteger(index) || Number(index) < 0 || Number(index) >= result.rolls.length))))
      || (['criticalSuccessDice', 'normalSuccessDice', 'failureDice', 'criticalFailureDice'].some((key) =>
        (rule as Record<string, unknown>)[key] !== undefined
          && (!Number.isSafeInteger((rule as Record<string, unknown>)[key])
            || Number((rule as Record<string, unknown>)[key]) < 0 || Number((rule as Record<string, unknown>)[key]) > 500)))
      || ((rule as Record<string, unknown>).groups !== undefined
        && (!Array.isArray((rule as Record<string, unknown>).groups)
          || ((rule as Record<string, unknown>).groups as unknown[]).length > result.rolls.length
          || ((rule as Record<string, unknown>).groups as unknown[]).some((group) => !Array.isArray(group)
            || group.length > result.rolls.length
            || group.some((index) => !Number.isSafeInteger(index) || Number(index) < 0 || Number(index) >= result.rolls.length))))
      || ((rule as Record<string, unknown>).searchStats !== undefined
        && (() => {
          const stats = (rule as Record<string, unknown>).searchStats as Record<string, unknown>;
          return !stats || typeof stats !== 'object' || Array.isArray(stats)
            || !Number.isSafeInteger(stats.nodes) || Number(stats.nodes) < 0 || Number(stats.nodes) > 500_000
            || !Number.isSafeInteger(stats.budget) || Number(stats.budget) < 100 || Number(stats.budget) > 500_000
            || typeof stats.optimal !== 'boolean' || Number(stats.nodes) > Number(stats.budget);
        })())
      || ((rule as Record<string, unknown>).dieTrace !== undefined
        && (!Array.isArray((rule as Record<string, unknown>).dieTrace)
          || ((rule as Record<string, unknown>).dieTrace as unknown[]).length > result.rolls.length
          || ((rule as Record<string, unknown>).dieTrace as unknown[]).some((trace) => {
            if (!trace || typeof trace !== 'object' || Array.isArray(trace)) return true;
            const item = trace as Record<string, unknown>;
            return !Number.isSafeInteger(item.dieIndex) || Number(item.dieIndex) < 0 || Number(item.dieIndex) >= result.rolls.length
              || typeof item.outcome !== 'string' || !['filtered-out', 'neutral', 'matched', 'not-matched', 'success', 'failure', 'success-and-failure', 'grouped', 'not-grouped', 'not-selected', 'selected', 'below-threshold', 'critical-success', 'critical-failure', 'group-excluded', 'group-condition-excluded', 'group-source-excluded', 'group-expression-excluded'].includes(item.outcome)
              || typeof item.reason !== 'string' || item.reason.length > 160
              || typeof item.consumed !== 'boolean'
              || (item.baseOutcome !== undefined && !['critical-success', 'critical-failure', 'success', 'failure'].includes(String(item.baseOutcome)))
              || (item.groupIndex !== undefined && (!Number.isSafeInteger(item.groupIndex) || Number(item.groupIndex) < 1 || Number(item.groupIndex) > result.rolls.length))
              || (item.classificationPriority !== undefined && (!Number.isSafeInteger(item.classificationPriority) || Number(item.classificationPriority) < -101 || Number(item.classificationPriority) > 100))
              || (item.classificationProtected !== undefined && typeof item.classificationProtected !== 'boolean');
          })
          || new Set(((rule as Record<string, unknown>).dieTrace as Array<Record<string, unknown>>).map((trace) => trace?.dieIndex)).size !== ((rule as Record<string, unknown>).dieTrace as unknown[]).length)))) return false;
    if (((evaluation as Record<string, unknown>).consumedDice !== undefined
      && (!Number.isSafeInteger((evaluation as Record<string, unknown>).consumedDice)
        || Number((evaluation as Record<string, unknown>).consumedDice) < 0 || Number((evaluation as Record<string, unknown>).consumedDice) > 500))
      || ((evaluation as Record<string, unknown>).remainingDice !== undefined
        && (!Number.isSafeInteger((evaluation as Record<string, unknown>).remainingDice)
          || Number((evaluation as Record<string, unknown>).remainingDice) < 0 || Number((evaluation as Record<string, unknown>).remainingDice) > 500))) return false;
  }
  return true;
}
