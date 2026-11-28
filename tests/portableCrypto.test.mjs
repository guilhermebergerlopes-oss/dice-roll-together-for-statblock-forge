import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex } from '../src/platform/sha256.ts';
import { constantTimeEqual, fromHex, secureRandomBytes, secureRandomInt, secureRandomUUID, toHex } from '../src/platform/portableCrypto.ts';

test('portable SHA-256 matches standard vectors', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('The quick brown fox jumps over the lazy dog'), 'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592');
});

test('portable random UUID uses RFC 4122 version 4 shape', () => {
  assert.match(secureRandomUUID(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('portable random helpers enforce bounds and produce correctly encoded bytes', () => {
  const bytes = secureRandomBytes(24);
  assert.equal(bytes.length, 24);
  assert.equal(toHex(bytes).length, 48);
  assert.deepEqual(fromHex(toHex(bytes)), bytes);
  for (let index = 0; index < 100; index += 1) {
    const value = secureRandomInt(7);
    assert.ok(Number.isInteger(value) && value >= 0 && value < 7);
  }
  assert.throws(() => secureRandomInt(0));
  assert.throws(() => secureRandomBytes(0));
});

test('constant-time digest comparison requires equal bytes and equal lengths', () => {
  assert.equal(constantTimeEqual(fromHex('aabbcc'), fromHex('aabbcc')), true);
  assert.equal(constantTimeEqual(fromHex('aabbcc'), fromHex('aabbcd')), false);
  assert.equal(constantTimeEqual(fromHex('aabbcc'), fromHex('aabb')), false);
});
