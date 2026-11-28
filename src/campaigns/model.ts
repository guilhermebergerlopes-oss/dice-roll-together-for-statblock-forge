import { secureRandomUUID as randomUUID } from '../platform/portableCrypto.ts';
import { isSharedRollLogEntry, type SharedRollLogEntry } from '../roll-log/model.ts';

export interface CampaignPlayer {
  id: string;
  displayName: string;
  /** Stable host-side player ID associated with this campaign roster entry. */
  playerId?: string;
  /** SHA-256 hash of the GM-issued campaign entry secret. Plaintext is never persisted. */
  returnCodeHash?: string;
  returnCodeIssuedAt?: number;
  /** Set only after the GM approves this roster member's first campaign character sheet. */
  campaignCharacterApprovedAt?: number;
  addedAt: number;
}

export interface Campaign {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  templateIds: string[];
  players: CampaignPlayer[];
  diceLog: SharedRollLogEntry[];
}

export function isCampaignPlayer(value: unknown): value is CampaignPlayer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && /^[0-9a-f-]{36}$/i.test(item.id)
    && typeof item.displayName === 'string' && item.displayName.trim().length > 0 && item.displayName.length <= 64
    && (item.playerId === undefined || (typeof item.playerId === 'string' && item.playerId.length <= 100))
    && (item.returnCodeHash === undefined || (typeof item.returnCodeHash === 'string' && /^[a-f0-9]{64}$/i.test(item.returnCodeHash)))
    && (item.returnCodeIssuedAt === undefined || (typeof item.returnCodeIssuedAt === 'number' && Number.isFinite(item.returnCodeIssuedAt)))
    && (item.campaignCharacterApprovedAt === undefined || (typeof item.campaignCharacterApprovedAt === 'number' && Number.isFinite(item.campaignCharacterApprovedAt)))
    && typeof item.addedAt === 'number' && Number.isFinite(item.addedAt);
}

export function isCampaign(value: unknown): value is Campaign {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && /^[0-9a-f-]{36}$/i.test(item.id)
    && typeof item.name === 'string' && item.name.trim().length > 0 && item.name.length <= 80
    && typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
    && typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
    && Array.isArray(item.templateIds) && item.templateIds.length <= 32
    && item.templateIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 128)
    && new Set(item.templateIds).size === item.templateIds.length
    && Array.isArray(item.players) && item.players.length <= 100 && item.players.every(isCampaignPlayer)
    && Array.isArray(item.diceLog) && item.diceLog.length <= 1000 && item.diceLog.every(isSharedRollLogEntry);
}

export function makeCampaign(name: string): Campaign {
  const cleanName = name.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80);
  if (!cleanName) throw new Error('Enter a campaign name.');
  return {
    id: randomUUID(), name: cleanName, createdAt: Date.now(), updatedAt: Date.now(),
    templateIds: [], players: [], diceLog: [],
  };
}
