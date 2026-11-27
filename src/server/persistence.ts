import { isSharedRollLogEntry, type SharedRollLogEntry } from '../roll-log/model.ts';
import type { PersistedRestSessionAuthority } from './rest/restSessionAuthority.ts';
import { isPersistedVerifiedCharacterProfiles, type PersistedVerifiedCharacterProfiles } from './verification/verifiedCharacterProfiles.ts';

export interface PersistedHostPlayerV1 {
  playerId: string;
  displayName: string;
  connectedAt: number;
  lastSeenAt: number;
  /** SHA-256 digest only. Raw resume credentials are never written to disk. */
  tokenHash: string;
  processedRollRequestIds: string[];
  /** Stable campaign roster ID; optional for older host snapshots. */
  campaignRosterId?: string;
}

export interface PersistedHostStateV1 {
  schemaVersion: 1;
  savedAt: number;
  /** True only when the last host stopped unexpectedly or was unloaded for recovery. */
  resumeAvailable: boolean;
  players: PersistedHostPlayerV1[];
  rollLog: SharedRollLogEntry[];
  restAuthority: PersistedRestSessionAuthority;
  /** Optional for backward compatibility with alpha.1-alpha.8 host snapshots. */
  verifiedCharacters?: PersistedVerifiedCharacterProfiles;
}

export interface HostStatePersistence {
  loadHostState(): Promise<unknown>;
  saveHostState(state: PersistedHostStateV1): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function isPersistedHostStateV1(value: unknown): value is PersistedHostStateV1 {
  if (!isRecord(value) || value.schemaVersion !== 1 || typeof value.savedAt !== 'number'
    || !Number.isFinite(value.savedAt) || typeof value.resumeAvailable !== 'boolean' || !Array.isArray(value.players) || value.players.length > 32
    || !Array.isArray(value.rollLog) || value.rollLog.length > 500 || !isRecord(value.restAuthority)) return false;
  const playerIds = new Set<string>();
  const playersValid = value.players.every((item) => {
    if (!isRecord(item) || typeof item.playerId !== 'string' || item.playerId.length < 1 || item.playerId.length > 128
      || playerIds.has(item.playerId) || typeof item.displayName !== 'string' || item.displayName.length < 1 || item.displayName.length > 40
      || typeof item.connectedAt !== 'number' || !Number.isFinite(item.connectedAt)
      || typeof item.lastSeenAt !== 'number' || !Number.isFinite(item.lastSeenAt)
      || typeof item.tokenHash !== 'string' || !/^[a-f0-9]{64}$/i.test(item.tokenHash)
      || !Array.isArray(item.processedRollRequestIds) || item.processedRollRequestIds.length > 500
      || item.processedRollRequestIds.some((id) => typeof id !== 'string' || id.length < 1 || id.length > 100)
      || (item.campaignRosterId !== undefined && (typeof item.campaignRosterId !== 'string' || !/^[0-9a-f-]{36}$/i.test(item.campaignRosterId)))) return false;
    playerIds.add(item.playerId);
    return new Set(item.processedRollRequestIds).size === item.processedRollRequestIds.length;
  });
  const authority = value.restAuthority;
  const authorityShapeValid = (authority.version === 1 || authority.version === 2 || authority.version === 3 || authority.version === 4) && Array.isArray(authority.profiles)
    && authority.profiles.length <= 256
    && (authority.version === 1 || (Array.isArray(authority.stateProposals) && authority.stateProposals.length <= 256))
    && (authority.version < 3 || (Array.isArray(authority.forOthersGrants) && authority.forOthersGrants.length <= 512))
    && (authority.version !== 4 || (Array.isArray(authority.forOthersPending) && authority.forOthersPending.length <= 64))
    && Array.isArray(authority.pending)
    && authority.pending.length <= 64 && Array.isArray(authority.completed)
    && authority.completed.length <= 500 && Array.isArray(authority.log) && authority.log.length <= 500;
  const verifiedValid = value.verifiedCharacters === undefined || isPersistedVerifiedCharacterProfiles(value.verifiedCharacters);
  return playersValid && authorityShapeValid && verifiedValid && value.rollLog.every(isSharedRollLogEntry);
}
