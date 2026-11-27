import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  scrypt,
  timingSafeEqual,
  X509Certificate,
} from 'node:crypto';
import type { EphemeralTlsIdentity } from './ephemeralTlsIdentity.ts';
import { normalizeCertificateFingerprint } from './ephemeralTlsIdentity.ts';

const AAD = Buffer.from('dice-roll-together:host-tls-identity:v1', 'utf8');
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SCRYPT_OPTIONS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;
const MAX_CIPHERTEXT_BYTES = 24 * 1024;

/** Ciphertext-only certificate record. Private key and certificate PEM are never stored in clear text. */
export interface EncryptedHostTlsIdentityV1 {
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

export function isEncryptedHostTlsIdentity(value: unknown): value is EncryptedHostTlsIdentityV1 {
  return isRecord(value) && value.version === 1
    && isBase64Url(value.salt, 20, 32)
    && isBase64Url(value.iv, 16, 24)
    && isBase64Url(value.tag, 20, 24)
    && isBase64Url(value.ciphertext, 40, 32_768);
}

function validatePassphrase(passphrase: string): void {
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 256
    || passphrase.trim().length < 12 || /[\u0000-\u001f\u007f]/.test(passphrase)) {
    throw new Error('Use a host TLS unlock passphrase with at least 12 characters. It is used only on the GM computer and is never sent to players.');
  }
}

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS, (error, key) => {
      if (error) reject(error);
      else resolve(key as Buffer);
    });
  });
}

/** Validates the certificate/private-key pair before it is encrypted or handed to HTTPS. */
export function isValidHostTlsIdentity(value: unknown): value is EphemeralTlsIdentity {
  if (!isRecord(value) || typeof value.key !== 'string' || value.key.length < 100 || value.key.length > 16_384
    || typeof value.cert !== 'string' || value.cert.length < 100 || value.cert.length > 16_384
    || typeof value.fingerprint !== 'string' || typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)
    || typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt)) return false;
  try {
    const certificate = new X509Certificate(value.cert);
    const privateKey = createPrivateKey(value.key);
    if (privateKey.asymmetricKeyType !== 'ec' || certificate.publicKey.asymmetricKeyType !== 'ec') return false;
    if (certificate.subject !== certificate.issuer || !certificate.verify(certificate.publicKey)) return false;
    const privatePublic = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }) as Buffer;
    const certificatePublic = certificate.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
    if (privatePublic.length !== certificatePublic.length || !timingSafeEqual(privatePublic, certificatePublic)) return false;
    const actualFingerprint = `sha256:${createHash('sha256').update(certificate.raw).digest('hex')}`;
    if (normalizeCertificateFingerprint(value.fingerprint) !== actualFingerprint) return false;
    const notBefore = Date.parse(certificate.validFrom);
    const notAfter = Date.parse(certificate.validTo);
    if (!Number.isFinite(notBefore) || !Number.isFinite(notAfter) || notAfter <= notBefore) return false;
    if (Math.abs(value.expiresAt - notAfter) > 2_000) return false;
    if (value.createdAt > notAfter || value.createdAt < notBefore - 10 * 60_000) return false;
    if (!certificate.subjectAltName?.includes('DNS:localhost')) return false;
    return true;
  } catch {
    return false;
  }
}

export async function encryptHostTlsIdentity(identity: EphemeralTlsIdentity, passphrase: string): Promise<EncryptedHostTlsIdentityV1> {
  validatePassphrase(passphrase);
  if (!isValidHostTlsIdentity(identity)) throw new Error('The host TLS certificate and private key are invalid or do not match.');
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(passphrase, salt);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(AAD);
    const serialized = JSON.stringify(identity);
    const ciphertext = Buffer.concat([cipher.update(serialized, 'utf8'), cipher.final()]);
    if (ciphertext.length > MAX_CIPHERTEXT_BYTES) throw new Error('The host TLS identity exceeds the encrypted storage limit.');
    return {
      version: 1,
      salt: salt.toString('base64url'),
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      ciphertext: ciphertext.toString('base64url'),
    };
  } finally {
    key.fill(0);
  }
}

export async function decryptHostTlsIdentity(encrypted: EncryptedHostTlsIdentityV1, passphrase: string): Promise<EphemeralTlsIdentity> {
  validatePassphrase(passphrase);
  if (!isEncryptedHostTlsIdentity(encrypted)) throw new Error('The saved host TLS identity is malformed.');
  const salt = Buffer.from(encrypted.salt, 'base64url');
  const iv = Buffer.from(encrypted.iv, 'base64url');
  const tag = Buffer.from(encrypted.tag, 'base64url');
  const ciphertext = Buffer.from(encrypted.ciphertext, 'base64url');
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length > MAX_CIPHERTEXT_BYTES) {
    throw new Error('The saved host TLS identity has invalid cryptographic fields.');
  }
  const key = await deriveKey(passphrase, salt);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed: unknown = JSON.parse(plaintext);
    if (!isValidHostTlsIdentity(parsed)) throw new Error('The decrypted host TLS identity is invalid.');
    return structuredClone(parsed);
  } catch {
    throw new Error('Could not unlock the saved host TLS identity. Check the local passphrase or rotate the saved identity.');
  } finally {
    key.fill(0);
  }
}
