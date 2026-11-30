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
      'total-threshold', 'highest-lowest', 'sequence',
    ]);
    if (!Number.isSafeInteger(evaluation.successes) || Number(evaluation.successes) < 0 || Number(evaluation.successes) > 10_000_000
      || !Number.isSafeInteger(evaluation.netSuccesses) || Math.abs(Number(evaluation.netSuccesses)) > 10_000_000
      || !Number.isSafeInteger(evaluation.diceCount) || Number(evaluation.diceCount) < 0 || Number(evaluation.diceCount) > 500
      || !Array.isArray(evaluation.rules) || evaluation.rules.length > 12) return false;
    if (evaluation.rules.some((rule) => !rule || typeof rule !== 'object' || Array.isArray(rule)
      || typeof (rule as Record<string, unknown>).id !== 'string'
      || !/^[A-Za-z0-9_-]{1,40}$/.test(String((rule as Record<string, unknown>).id))
      || !validRuleTypes.has(String((rule as Record<string, unknown>).type))
      || !Number.isSafeInteger((rule as Record<string, unknown>).successes)
      || Math.abs(Number((rule as Record<string, unknown>).successes)) > 1_000_000
      || typeof (rule as Record<string, unknown>).detail !== 'string'
      || String((rule as Record<string, unknown>).detail).length > 240)) return false;
  }
  return true;
}
