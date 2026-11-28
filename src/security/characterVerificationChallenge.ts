import { sha256Hex, secureRandomBytes as randomBytes, secureRandomUUID as randomUUID, constantTimeEqual, toHex } from '../platform/portableCrypto.ts';

export interface CharacterVerificationChallenge {
  challengeId: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

/** Client-calculated freshness digest. This is not a signature or proof of truthful source values. */
export interface CharacterVerificationSourceProof {
  challengeId: string;
  nonce: string;
  issuedAt: number;
  digest: string;
}

export interface CharacterVerificationProfileCore {
  version: 3;
  characterId: string;
  characterName: string;
  sourceRevision: string;
  templateId: string;
  templateFingerprint: string;
  referenceValues: Record<string, number>;
}

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_CHALLENGES = 256;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function profileCore(value: CharacterVerificationProfileCore): CharacterVerificationProfileCore {
  return {
    version: 3,
    characterId: value.characterId,
    characterName: value.characterName,
    sourceRevision: value.sourceRevision,
    templateId: value.templateId,
    templateFingerprint: value.templateFingerprint,
    referenceValues: Object.fromEntries(Object.entries(value.referenceValues).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function challengeCore(challenge: Pick<CharacterVerificationChallenge, 'challengeId' | 'nonce' | 'issuedAt'>) {
  return { challengeId: challenge.challengeId, nonce: challenge.nonce, issuedAt: challenge.issuedAt };
}

export function computeCharacterVerificationDigest(
  profile: CharacterVerificationProfileCore,
  challenge: Pick<CharacterVerificationChallenge, 'challengeId' | 'nonce' | 'issuedAt'>,
): string {
  const payload = stableJson({ challenge: challengeCore(challenge), profile: profileCore(profile) });
  return sha256Hex(payload);
}

export function createCharacterVerificationSourceProof(
  profile: CharacterVerificationProfileCore,
  challenge: CharacterVerificationChallenge,
  now = Date.now(),
): CharacterVerificationSourceProof {
  if (!isRecord(challenge) || typeof challenge.challengeId !== 'string'
    || !/^[0-9a-f-]{36}$/i.test(challenge.challengeId)
    || typeof challenge.nonce !== 'string' || !/^[a-f0-9]{64}$/.test(challenge.nonce)
    || !Number.isFinite(challenge.issuedAt) || !Number.isFinite(challenge.expiresAt)
    || challenge.expiresAt <= now || challenge.issuedAt > now + 30_000) {
    throw new Error('The GM character-verification challenge is missing or expired. Request a new challenge.');
  }
  return {
    challengeId: challenge.challengeId,
    nonce: challenge.nonce,
    issuedAt: challenge.issuedAt,
    digest: computeCharacterVerificationDigest(profile, challenge),
  };
}

interface ChallengeRecord extends CharacterVerificationChallenge {
  ownerPlayerId: string;
}

/** One-use, player-bound challenges prevent replaying an old character snapshot proposal. */
export class CharacterVerificationChallengeRegistry {
  private readonly pending = new Map<string, ChallengeRecord>();

  issue(ownerPlayerId: string, now = Date.now()): CharacterVerificationChallenge {
    if (typeof ownerPlayerId !== 'string' || ownerPlayerId.trim().length < 1 || ownerPlayerId.length > 128) {
      throw new Error('A valid connected player is required for a character-verification challenge.');
    }
    if (!Number.isFinite(now)) throw new Error('The challenge clock is invalid.');
    this.prune(now);
    if (!this.pending.has(ownerPlayerId) && this.pending.size >= MAX_PENDING_CHALLENGES) {
      throw new Error('The host has too many pending verification challenges. Try again shortly.');
    }
    const challenge: ChallengeRecord = {
      ownerPlayerId,
      challengeId: randomUUID(),
      nonce: toHex(randomBytes(32)),
      issuedAt: now,
      expiresAt: now + CHALLENGE_TTL_MS,
    };
    this.pending.set(ownerPlayerId, challenge);
    return {
      challengeId: challenge.challengeId,
      nonce: challenge.nonce,
      issuedAt: challenge.issuedAt,
      expiresAt: challenge.expiresAt,
    };
  }

  verifyAndConsume(
    ownerPlayerId: string,
    profile: CharacterVerificationProfileCore,
    proof: CharacterVerificationSourceProof,
    now = Date.now(),
  ): { challengeId: string; digest: string; issuedAt: number; verifiedAt: number } {
    const pending = this.pending.get(ownerPlayerId);
    if (!pending) throw new Error('Request a fresh character-verification challenge from the GM before submitting this profile.');
    if (now > pending.expiresAt || now < pending.issuedAt - 30_000) {
      this.pending.delete(ownerPlayerId);
      throw new Error('The character-verification challenge expired. Request a new challenge.');
    }
    if (!isRecord(proof) || proof.challengeId !== pending.challengeId || proof.nonce !== pending.nonce
      || proof.issuedAt !== pending.issuedAt || typeof proof.digest !== 'string' || !/^[a-f0-9]{64}$/.test(proof.digest)) {
      throw new Error('The character snapshot does not match the latest challenge issued to this player. Request a new challenge.');
    }
    const expected = computeCharacterVerificationDigest(profile, pending);
    const expectedBuffer = Uint8Array.from(expected.match(/.{2}/g) ?? [], (part) => Number.parseInt(part, 16));
    const suppliedBuffer = Uint8Array.from(proof.digest.match(/.{2}/g) ?? [], (part) => Number.parseInt(part, 16));
    if (!constantTimeEqual(expectedBuffer, suppliedBuffer)) {
      throw new Error('The character snapshot digest is invalid. Re-read the character in Statblock Forge and submit again.');
    }
    this.pending.delete(ownerPlayerId);
    return { challengeId: pending.challengeId, digest: expected, issuedAt: pending.issuedAt, verifiedAt: now };
  }

  clearPlayer(ownerPlayerId: string): void { this.pending.delete(ownerPlayerId); }
  clear(): void { this.pending.clear(); }

  private prune(now: number): void {
    for (const [playerId, challenge] of this.pending) {
      if (challenge.expiresAt < now) this.pending.delete(playerId);
    }
  }
}
