import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { isCertificateFingerprint, normalizeCertificateFingerprint } from './ephemeralTlsIdentity.ts';

const AAD = Buffer.from('dice-roll-together:player-resume:v1', 'utf8');
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SCRYPT_OPTIONS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

export interface ResumeCredentialPayload {
  hostUrl: string;
  playerId: string;
  resumeToken: string;
  /** Required for WSS; binds the saved credential to the exact host certificate. */
  certificateFingerprint?: string;
  savedAt: number;
}

/** Ciphertext-only record safe to keep in Obsidian plugin data. */
export interface EncryptedResumeCredentialV1 {
  version: 1;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isBase64Url(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max && /^[A-Za-z0-9_-]+$/.test(value);
}

export function isEncryptedResumeCredential(value: unknown): value is EncryptedResumeCredentialV1 {
  return isRecord(value) && value.version === 1
    && isBase64Url(value.salt, 20, 32)
    && isBase64Url(value.iv, 16, 24)
    && isBase64Url(value.tag, 20, 24)
    && isBase64Url(value.ciphertext, 40, 4096);
}

function validatePayload(value: unknown): value is ResumeCredentialPayload {
  if (!isRecord(value) || typeof value.hostUrl !== 'string' || value.hostUrl.length > 300
    || typeof value.playerId !== 'string' || value.playerId.length < 1 || value.playerId.length > 128
    || typeof value.resumeToken !== 'string' || value.resumeToken.length < 32 || value.resumeToken.length > 256
    || typeof value.savedAt !== 'number' || !Number.isFinite(value.savedAt)) return false;
  let url: URL;
  try { url = new URL(value.hostUrl); } catch { return false; }
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.protocol === 'wss:') return isCertificateFingerprint(value.certificateFingerprint);
  return url.protocol === 'ws:' && (value.certificateFingerprint === undefined || isCertificateFingerprint(value.certificateFingerprint));
}

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS, (error, key) => {
      if (error) reject(error);
      else resolve(key as Buffer);
    });
  });
}

function validatePassphrase(passphrase: string): void {
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 256
    || passphrase.trim().length < 12 || /[\u0000-\u001f\u007f]/.test(passphrase)) {
    throw new Error('Use a local unlock passphrase with at least 12 characters. This passphrase is never sent to the GM.');
  }
}

export async function encryptResumeCredential(
  payload: Omit<ResumeCredentialPayload, 'savedAt'> & { savedAt?: number },
  passphrase: string,
): Promise<EncryptedResumeCredentialV1> {
  validatePassphrase(passphrase);
  const normalized: ResumeCredentialPayload = { ...payload, ...(payload.certificateFingerprint ? { certificateFingerprint: normalizeCertificateFingerprint(payload.certificateFingerprint) } : {}), savedAt: payload.savedAt ?? Date.now() };
  if (!validatePayload(normalized)) throw new Error('The player reconnection credential is invalid.');
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(passphrase, salt);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(AAD);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(normalized), 'utf8'), cipher.final()]);
    return {
      version: 1,
      salt: salt.toString('base64url'),
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      ciphertext: encrypted.toString('base64url'),
    };
  } finally {
    key.fill(0);
  }
}

export async function decryptResumeCredential(
  encrypted: EncryptedResumeCredentialV1,
  passphrase: string,
): Promise<ResumeCredentialPayload> {
  validatePassphrase(passphrase);
  if (!isEncryptedResumeCredential(encrypted)) throw new Error('The saved reconnection credential is malformed.');
  const salt = Buffer.from(encrypted.salt, 'base64url');
  const iv = Buffer.from(encrypted.iv, 'base64url');
  const tag = Buffer.from(encrypted.tag, 'base64url');
  const ciphertext = Buffer.from(encrypted.ciphertext, 'base64url');
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length > 3072) {
    throw new Error('The saved reconnection credential has invalid cryptographic fields.');
  }
  const key = await deriveKey(passphrase, salt);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed: unknown = JSON.parse(plaintext);
    if (!validatePayload(parsed)) throw new Error('The decrypted reconnection credential contains invalid data.');
    return structuredClone(parsed);
  } catch {
    throw new Error('Could not unlock the saved connection. Check the local passphrase or clear the damaged credential.');
  } finally {
    key.fill(0);
  }
}
