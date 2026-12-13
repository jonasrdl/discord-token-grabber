import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { test } from 'node:test';

import { deriveKey, decryptCbc, decryptGcm, decryptTokens, encryptedOffsets } from '../src/crypto.js';
import { extractTokens, isToken, userIdFromToken } from '../src/tokens.js';

/** Build a structurally valid classic token for a given user id. */
function makeToken(userId = '123456789012345678') {
  const head = Buffer.from(userId, 'latin1').toString('base64url');
  return `${head}.Gh3xYk.${'k'.repeat(38)}`;
}

const TOKEN = makeToken();

test('extracts a classic token', () => {
  const text = `\u0000\u0001token\u0001${TOKEN}\u0000rest of the leveldb record`;
  const tokens = extractTokens(text);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].token, TOKEN);
  assert.equal(tokens[0].kind, 'classic');
  assert.equal(tokens[0].userId, '123456789012345678');
});

test('extracts an mfa token', () => {
  const payload = Buffer.from('123456789012345678', 'latin1').toString('base64url') + 'a'.repeat(84 - 24);
  const token = `mfa.${payload}`;
  const tokens = extractTokens(`\u0000${token}\u0000`);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].kind, 'mfa');
  assert.equal(tokens[0].userId, '123456789012345678');
});

test('deduplicates repeated tokens', () => {
  assert.equal(extractTokens(`${TOKEN} ${TOKEN} ${TOKEN}`).length, 1);
});

test('rejects look-alike strings and short ids', () => {
  const uuid = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
  const shortId = `${Buffer.from('12345', 'latin1').toString('base64url')}.abcDEF.${'z'.repeat(27)}`;
  const noDots = 'A'.repeat(80);

  assert.equal(isToken(uuid), false);
  assert.equal(isToken(shortId), false);
  assert.equal(isToken(noDots), false);
  assert.equal(userIdFromToken('nonsense'), null);
  assert.deepEqual(extractTokens(`${uuid} ${shortId}`), []);
});

test('does not slice a token out of a longer base64url run', () => {
  assert.deepEqual(extractTokens(`x${TOKEN}x`), []);
});

test('finds ciphertext offsets after the v10/v11 markers', () => {
  assert.deepEqual(encryptedOffsets('abcv10abcd'), [6]);
  assert.deepEqual(encryptedOffsets('v11x'), [3]);
  assert.deepEqual(encryptedOffsets('nothing'), []);
});

test('decrypts a v10 (AES-128-CBC) value with the derived key', () => {
  const key = deriveKey('peanuts');
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
  const blob = `v10${Buffer.concat([cipher.update(TOKEN, 'utf8'), cipher.final()]).toString('latin1')}`;

  const text = `\u0000\u0001token\u0001\u0000\u0016${blob}\u0000\u0001\u0000`;
  assert.equal(decryptTokens(text, { key, mode: 'cbc' }).includes(TOKEN), true);
});

test('decrypts a v10 (AES-256-GCM) value', () => {
  const key = Buffer.alloc(32, 7);
  const nonce = Buffer.alloc(12, 3);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(TOKEN, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const blob = `v10${Buffer.concat([nonce, ciphertext, tag]).toString('latin1')}`;

  assert.equal(decryptTokens(`prefix${blob}suffix`, { key, mode: 'gcm' }).includes(TOKEN), true);
  assert.equal(decryptGcm(Buffer.concat([nonce, ciphertext, tag]), key), TOKEN);
});

test('cbc decryption pads and tolerates trailing NULs', () => {
  const key = deriveKey('peanuts');
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
  const payload = Buffer.concat([cipher.update(Buffer.from('hello', 'utf8')), cipher.final()]);
  assert.equal(decryptCbc(payload, key), 'hello');
});

test('wrong key yields nothing', () => {
  const key = deriveKey('peanuts');
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
  const blob = `v10${Buffer.concat([cipher.update(TOKEN, 'utf8'), cipher.final()]).toString('latin1')}`;
  assert.deepEqual(decryptTokens(blob, { key: deriveKey('wrong'), mode: 'cbc' }), []);
});
