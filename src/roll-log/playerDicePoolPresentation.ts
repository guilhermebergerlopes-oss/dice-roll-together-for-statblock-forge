import { isSharedRollLogEntry, type SharedRollLogEntry } from './model.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Claims a non-replayed result for a dice-pool request initiated by this player.
 * Public results from other players and historic replay events must not open a
 * result dialog on this client.
 */
export function consumeOwnCustomDicePoolResult(
  payload: unknown,
  pendingRequestIds: Set<string>,
  playerId: string | null,
): SharedRollLogEntry | null {
  if (!isRecord(payload) || payload.replayed === true || !isSharedRollLogEntry(payload.entry)) return null;
  const entry = payload.entry;
  if (!pendingRequestIds.has(entry.requestId)) return null;
  pendingRequestIds.delete(entry.requestId);
  if (!playerId || entry.playerId !== playerId) return null;
  return structuredClone(entry);
}
