export type RollLogActorFilter = 'all' | 'gm' | `player:${string}`;
export type RollLogSortOrder = 'newest' | 'oldest';

export interface RollLogParticipantOption {
  playerId: string;
  playerName: string;
}

export interface RollLogTimelineEntry {
  playerId: string;
  playerName: string;
  createdAt: number;
}

/** Builds stable participant options and always keeps the GM filter available. */
export function getRollLogParticipants(
  entries: readonly Pick<RollLogTimelineEntry, 'playerId' | 'playerName'>[],
  gmLabel = 'GM',
): RollLogParticipantOption[] {
  const participants = new Map<string, RollLogParticipantOption>([
    ['gm', { playerId: 'gm', playerName: gmLabel }],
  ]);
  for (const entry of entries) {
    if (typeof entry.playerId !== 'string' || !entry.playerId) continue;
    const playerName = entry.playerId === 'gm' ? gmLabel : entry.playerName.trim();
    participants.set(entry.playerId, {
      playerId: entry.playerId,
      playerName: playerName || 'Player',
    });
  }
  return [...participants.values()].sort((left, right) => {
    if (left.playerId === 'gm') return -1;
    if (right.playerId === 'gm') return 1;
    return left.playerName.localeCompare(right.playerName);
  });
}

/** Filters by GM/player and returns the requested chronological order without mutating the source. */
export function filterAndSortRollLog<T extends RollLogTimelineEntry>(
  entries: readonly T[],
  actorFilter: RollLogActorFilter,
  sortOrder: RollLogSortOrder,
): T[] {
  const filtered = entries.filter((entry) => {
    if (actorFilter === 'all') return true;
    if (actorFilter === 'gm') return entry.playerId === 'gm';
    return entry.playerId === actorFilter.slice('player:'.length);
  });
  return filtered
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => {
      const timeDifference = sortOrder === 'newest'
        ? right.entry.createdAt - left.entry.createdAt
        : left.entry.createdAt - right.entry.createdAt;
      return timeDifference || left.index - right.index;
    })
    .map(({ entry }) => entry);
}
