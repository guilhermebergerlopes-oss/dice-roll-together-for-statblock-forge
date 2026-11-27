import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';

const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SCRYPT_OPTIONS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

export interface SupabaseAuthSessionPayload {
  projectUrl: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userId: string;
  savedAt: number;
}

export interface EncryptedSupabaseAuthSessionV1 {
  version: 1;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isB64Url(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max && /^[A-Za-z0-9_-]+$/.test(value);
}

export function isEncryptedSupabaseAuthSession(value: unknown): value is EncryptedSupabaseAuthSessionV1 {
  return isRecord(value) && value.version === 1
    && isB64Url(value.salt, 20, 32) && isB64Url(value.iv, 16, 24)
    && isB64Url(value.tag, 20, 24) && isB64Url(value.ciphertext, 80, 22_000);
}

function validateProjectUrl(projectUrl: string): string {
  let url: URL;
  try { url = new URL(projectUrl); } catch { throw new Error('The saved Supabase project URL is invalid.'); }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) throw new Error('Saved Supabase sessions require HTTPS.');
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error('The saved Supabase project URL must contain only the project origin.');
  url.pathname = '';
  return url.origin;
}

function validatePassphrase(passphrase: string): void {
  if (typeof passphrase !== 'string' || passphrase.trim().length < 12 || passphrase.length > 256 || /[\u0000-\u001f\u007f]/.test(passphrase)) {
    throw new Error('Use a local vault passphrase with at least 12 characters. It is never sent to Supabase.');
  }
}

function validatePayload(value: unknown): value is SupabaseAuthSessionPayload {
  if (!isRecord(value) || typeof value.projectUrl !== 'string' || typeof value.accessToken !== 'string'
    || value.accessToken.length < 20 || value.accessToken.length > 8192
    || typeof value.refreshToken !== 'string' || value.refreshToken.length < 20 || value.refreshToken.length > 8192
    || typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt)
    || typeof value.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.userId)
    || typeof value.savedAt !== 'number' || !Number.isFinite(value.savedAt)) return false;
  try { return validateProjectUrl(value.projectUrl) === value.projectUrl; } catch { return false; }
}

function aad(projectUrl: string): Buffer {
  return Buffer.from(`dice-roll-together:supabase-auth-session:v1:${validateProjectUrl(projectUrl)}`, 'utf8');
}

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS, (error, key) => error ? reject(error) : resolve(key as Buffer));
  });
}

export async function encryptSupabaseAuthSession(
  payload: Omit<SupabaseAuthSessionPayload, 'savedAt'> & { savedAt?: number },
  passphrase: string,
): Promise<EncryptedSupabaseAuthSessionV1> {
  validatePassphrase(passphrase);
  const normalized: SupabaseAuthSessionPayload = {
    ...payload,
    projectUrl: validateProjectUrl(payload.projectUrl),
    savedAt: payload.savedAt ?? Date.now(),
  };
  if (!validatePayload(normalized)) throw new Error('The Supabase Auth session is invalid and cannot be saved.');
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(passphrase, salt);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(aad(normalized.projectUrl));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(normalized), 'utf8'), cipher.final()]);
    return { version: 1, salt: salt.toString('base64url'), iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), ciphertext: ciphertext.toString('base64url') };
  } finally { key.fill(0); }
}

export async function decryptSupabaseAuthSession(
  encrypted: EncryptedSupabaseAuthSessionV1,
  projectUrl: string,
  passphrase: string,
): Promise<SupabaseAuthSessionPayload> {
  validatePassphrase(passphrase);
  const normalizedProjectUrl = validateProjectUrl(projectUrl);
  if (!isEncryptedSupabaseAuthSession(encrypted)) throw new Error('The saved Supabase identity is malformed.');
  const salt = Buffer.from(encrypted.salt, 'base64url');
  const iv = Buffer.from(encrypted.iv, 'base64url');
  const tag = Buffer.from(encrypted.tag, 'base64url');
  const ciphertext = Buffer.from(encrypted.ciphertext, 'base64url');
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length > 16 * 1024) throw new Error('The saved Supabase identity contains invalid cryptographic fields.');
  const key = await deriveKey(passphrase, salt);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad(normalizedProjectUrl));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed: unknown = JSON.parse(plaintext);
    if (!validatePayload(parsed) || parsed.projectUrl !== normalizedProjectUrl) throw new Error('Saved Supabase identity does not match this project.');
    return structuredClone(parsed);
  } catch {
    throw new Error('Could not unlock the saved Supabase identity. Check the local passphrase and project URL.');
  } finally { key.fill(0); }
}

/** Encrypted local-only Supabase metadata such as the GM room-resume invitation. */
export async function encryptSupabaseVaultValue(
  projectUrl: string,
  purpose: string,
  value: unknown,
  passphrase: string,
): Promise<EncryptedSupabaseAuthSessionV1> {
  validatePassphrase(passphrase);
  const normalizedProjectUrl = validateProjectUrl(projectUrl);
  if (!/^[a-z0-9-]{1,40}$/i.test(purpose)) throw new Error('Invalid local Supabase vault purpose.');
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  if (plaintext.length < 2 || plaintext.length > 16 * 1024) throw new Error('The local Supabase vault item is empty or too large.');
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(passphrase, salt);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(`dice-roll-together:supabase-vault:v1:${purpose}:${normalizedProjectUrl}`, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return { version: 1, salt: salt.toString('base64url'), iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), ciphertext: ciphertext.toString('base64url') };
  } finally { key.fill(0); plaintext.fill(0); }
}

export async function decryptSupabaseVaultValue<T>(
  encrypted: EncryptedSupabaseAuthSessionV1,
  projectUrl: string,
  purpose: string,
  passphrase: string,
): Promise<T> {
  validatePassphrase(passphrase);
  const normalizedProjectUrl = validateProjectUrl(projectUrl);
  if (!/^[a-z0-9-]{1,40}$/i.test(purpose) || !isEncryptedSupabaseAuthSession(encrypted)) throw new Error('The saved local Supabase vault item is malformed.');
  const salt = Buffer.from(encrypted.salt, 'base64url');
  const iv = Buffer.from(encrypted.iv, 'base64url');
  const tag = Buffer.from(encrypted.tag, 'base64url');
  const ciphertext = Buffer.from(encrypted.ciphertext, 'base64url');
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length > 16 * 1024) throw new Error('The saved local Supabase vault item has invalid cryptographic fields.');
  const key = await deriveKey(passphrase, salt);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(`dice-roll-together:supabase-vault:v1:${purpose}:${normalizedProjectUrl}`, 'utf8'));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plaintext) as T;
  } catch {
    throw new Error('Could not unlock this saved Supabase item. Check the local passphrase and project URL.');
  } finally { key.fill(0); }
}
