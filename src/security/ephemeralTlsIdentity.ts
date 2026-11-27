import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

export interface EphemeralTlsIdentity {
  key: string;
  cert: string;
  fingerprint: string;
  createdAt: number;
  expiresAt: number;
}

function lengthBytes(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) { bytes.unshift(remaining & 0xff); remaining >>>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), lengthBytes(content.length), content]);
}

function sequence(...parts: Buffer[]): Buffer { return tlv(0x30, Buffer.concat(parts)); }
function set(...parts: Buffer[]): Buffer { return tlv(0x31, Buffer.concat(parts)); }
function octetString(value: Buffer): Buffer { return tlv(0x04, value); }
function bitString(value: Buffer, unusedBits = 0): Buffer { return tlv(0x03, Buffer.concat([Buffer.from([unusedBits]), value])); }
function utf8(value: string): Buffer { return tlv(0x0c, Buffer.from(value, 'utf8')); }
function boolean(value: boolean): Buffer { return tlv(0x01, Buffer.from([value ? 0xff : 0x00])); }

function encodeBase128(value: number): Buffer {
  const bytes = [value & 0x7f];
  let rest = Math.floor(value / 128);
  while (rest > 0) { bytes.unshift((rest & 0x7f) | 0x80); rest = Math.floor(rest / 128); }
  return Buffer.from(bytes);
}

function oid(value: string): Buffer {
  const arcs = value.split('.').map(Number);
  if (arcs.length < 2 || arcs.some((part) => !Number.isSafeInteger(part) || part < 0)) throw new Error('Invalid object identifier.');
  const first = arcs[0]!;
  const second = arcs[1]!;
  if (first > 2 || (first < 2 && second > 39)) throw new Error('Invalid object identifier.');
  const encoded = [encodeBase128(first * 40 + second), ...arcs.slice(2).map(encodeBase128)];
  return tlv(0x06, Buffer.concat(encoded));
}

function integer(value: Buffer): Buffer {
  let content = value;
  while (content.length > 1 && content[0] === 0 && (content[1]! & 0x80) === 0) content = content.subarray(1);
  if ((content[0]! & 0x80) !== 0) content = Buffer.concat([Buffer.from([0]), content]);
  return tlv(0x02, content);
}

function utcTime(date: Date): Buffer {
  const year = date.getUTCFullYear();
  if (year < 1950 || year >= 2050) throw new Error('TLS certificate validity is outside the UTCTime range.');
  const two = (value: number): string => String(value).padStart(2, '0');
  const value = `${two(year % 100)}${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(value, 'ascii'));
}

function extension(identifier: string, valueDer: Buffer, critical = false): Buffer {
  return sequence(oid(identifier), ...(critical ? [boolean(true)] : []), octetString(valueDer));
}

function pem(label: string, der: Buffer): string {
  const base64 = der.toString('base64');
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

/** Creates a per-host-runtime self-signed certificate. It is deliberately ephemeral:
 * after a host restart, players must verify and pin the new fingerprint out of band. */
export function createEphemeralTlsIdentity(now = Date.now()): EphemeralTlsIdentity {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const key = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const publicKeyDer = publicKey.export({ format: 'der', type: 'spki' });
  const signatureAlgorithm = sequence(oid('1.2.840.10045.4.3.2'));
  const commonName = sequence(set(sequence(oid('2.5.4.3'), utf8('Dice Roll Together Local Host'))));
  const createdAt = now;
  const notBefore = new Date(now - 5 * 60_000);
  const notAfter = new Date(now + 365 * 24 * 60 * 60_000);
  const subjectAltNames = sequence(
    tlv(0x82, Buffer.from('localhost', 'ascii')),
    tlv(0x87, Buffer.from([127, 0, 0, 1])),
    tlv(0x87, Buffer.from('00000000000000000000000000000001', 'hex')),
  );
  const extensions = sequence(
    extension('2.5.29.19', sequence(), true), // CA: false
    extension('2.5.29.15', bitString(Buffer.from([0x80]), 7), true), // digitalSignature
    extension('2.5.29.37', sequence(oid('1.3.6.1.5.5.7.3.1'))), // serverAuth
    extension('2.5.29.17', subjectAltNames),
  );
  const serial = randomBytes(16);
  serial[0] = serial[0]! & 0x7f;
  if (serial.every((byte) => byte === 0)) serial[15] = 1;
  const tbs = sequence(
    tlv(0xa0, integer(Buffer.from([2]))),
    integer(serial),
    signatureAlgorithm,
    commonName,
    sequence(utcTime(notBefore), utcTime(notAfter)),
    commonName,
    publicKeyDer,
    tlv(0xa3, extensions),
  );
  const signature = sign('sha256', tbs, privateKey);
  const certificateDer = sequence(tbs, signatureAlgorithm, bitString(signature));
  const cert = pem('CERTIFICATE', certificateDer);
  return {
    key,
    cert,
    fingerprint: `sha256:${createHash('sha256').update(certificateDer).digest('hex')}`,
    createdAt,
    expiresAt: notAfter.getTime(),
  };
}

export function normalizeCertificateFingerprint(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/^sha256:/, '').replace(/:/g, '');
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw new Error('Enter the full SHA-256 certificate fingerprint supplied by the GM.');
  return `sha256:${normalized}`;
}

export function isCertificateFingerprint(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try { normalizeCertificateFingerprint(value); return true; } catch { return false; }
}
