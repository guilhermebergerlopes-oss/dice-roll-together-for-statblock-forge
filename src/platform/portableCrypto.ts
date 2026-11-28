import { sha256Hex } from './sha256.ts';

/** Browser/WebView-safe cryptographic helpers shared by Desktop and Mobile paths. */
export { sha256Hex };

export function secureRandomBytes(length: number): Uint8Array {
  if (!Number.isSafeInteger(length) || length < 1 || length > 65_536) {
    throw new Error('Requested random byte length is outside the supported range.');
  }
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function secureRandomUUID(): string {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = secureRandomBytes(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function secureRandomInt(exclusiveMaximum: number): number {
  if (!Number.isSafeInteger(exclusiveMaximum) || exclusiveMaximum < 1 || exclusiveMaximum > 0x1_0000_0000) {
    throw new Error('Random integer upper bound must be between 1 and 2^32.');
  }
  const range = 0x1_0000_0000;
  const limit = Math.floor(range / exclusiveMaximum) * exclusiveMaximum;
  const sample = new Uint32Array(1);
  let value: number;
  do {
    globalThis.crypto.getRandomValues(sample);
    value = sample[0]!;
  } while (value >= limit);
  return value % exclusiveMaximum;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function fromHex(value: string): Uint8Array {
  if (value.length % 2 !== 0 || !/^[a-f0-9]*$/i.test(value)) throw new Error('Invalid hexadecimal value.');
  const output = new Uint8Array(value.length / 2);
  for (let index = 0; index < output.length; index += 1) output[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return output;
}

/** Constant-work comparison for equal-length public digests/tokens. */
export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index]! ^ right[index]!;
  return difference === 0;
}
