/** End-to-end encryption helpers for Supabase room messages and durable events. */
export interface EncryptedRoomPayload {
  version: 1;
  iv: string;
  ciphertext: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]{1,131072}$/.test(value)) throw new Error('Invalid encoded encrypted room payload.');
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function decodeRoomSecret(roomSecret: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]{43}$/.test(roomSecret)) throw new Error('Invalid room encryption secret.');
  const normalized = roomSecret.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (bytes.byteLength !== 32) throw new Error('Invalid room encryption secret.');
  return bytes;
}

function validateRoomId(roomId: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(roomId)) {
    throw new Error('Invalid room ID for encrypted payload.');
  }
}

async function deriveRoomKey(roomSecret: string, roomId: string, usage: KeyUsage[]): Promise<CryptoKey> {
  validateRoomId(roomId);
  const material = await globalThis.crypto.subtle.importKey('raw', decodeRoomSecret(roomSecret), 'HKDF', false, ['deriveKey']);
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(roomId),
      info: new TextEncoder().encode('dice-roll-together-room-message-v1'),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    usage,
  );
}

export async function encryptRoomPayload(roomSecret: string, roomId: string, value: unknown): Promise<EncryptedRoomPayload> {
  const key = await deriveRoomKey(roomSecret, roomId, ['encrypt']);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  if (plaintext.byteLength > 60 * 1024) throw new Error('Encrypted room payload exceeds the 60 KiB plaintext limit.');
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(roomId) },
    key,
    plaintext,
  );
  return { version: 1, iv: base64UrlEncode(iv), ciphertext: base64UrlEncode(new Uint8Array(ciphertext)) };
}

export async function decryptRoomPayload(roomSecret: string, roomId: string, value: unknown): Promise<unknown> {
  if (!isRecord(value) || value.version !== 1 || typeof value.iv !== 'string' || typeof value.ciphertext !== 'string') {
    throw new Error('Invalid encrypted room payload.');
  }
  const iv = base64UrlDecode(value.iv);
  if (iv.byteLength !== 12) throw new Error('Invalid encrypted room payload IV.');
  const ciphertext = base64UrlDecode(value.ciphertext);
  if (ciphertext.byteLength < 16 || ciphertext.byteLength > 64 * 1024) throw new Error('Invalid encrypted room payload size.');
  const key = await deriveRoomKey(roomSecret, roomId, ['decrypt']);
  const plaintext = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(roomId) },
    key,
    ciphertext,
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
}
