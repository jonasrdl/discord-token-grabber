import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { grab } from '../src/index.js';
import { makeToken, makeStoreFixture } from './helpers.js';

test('finds a plaintext token in a LevelDB store', async () => {
  const token = makeToken();
  const fixture = makeStoreFixture({ plaintext: [token] });

  try {
    const result = await grab({ platform: 'linux', home: path.join(fixture.root, '..'), extraDirs: [fixture.root] });
    assert.equal(result.tokens.length, 1);
    assert.equal(result.tokens[0].token, token);
    assert.equal(result.tokens[0].encrypted, false);
    assert.equal(result.tokens[0].profile, 'Default');
  } finally {
    fixture.cleanup();
  }
});

test('finds an encrypted v10 token when the key is known', async () => {
  const token = makeToken('987654321098765432');
  const fixture = makeStoreFixture({ encrypted: [token], password: 'peanuts' });

  try {
    const result = await grab({
      platform: 'linux',
      home: path.join(fixture.root, '..'),
      extraDirs: [fixture.root],
      password: 'peanuts',
    });
    assert.equal(result.tokens.length, 1);
    assert.equal(result.tokens[0].token, token);
    assert.equal(result.tokens[0].encrypted, true);
  } finally {
    fixture.cleanup();
  }
});

test('plaintext and encrypted values in the same store are merged without duplicates', async () => {
  const a = makeToken('111111111111111111');
  const b = makeToken('222222222222222222');
  const fixture = makeStoreFixture({ plaintext: [a], encrypted: [a, b], password: 'peanuts', files: 3 });

  try {
    const result = await grab({
      platform: 'linux',
      home: path.join(fixture.root, '..'),
      extraDirs: [fixture.root],
      password: 'peanuts',
    });
    assert.deepEqual(result.tokens.map((entry) => entry.token).sort(), [a, b].sort());
  } finally {
    fixture.cleanup();
  }
});

test('--no-decrypt leaves encrypted values alone', async () => {
  const token = makeToken();
  const fixture = makeStoreFixture({ encrypted: [token], password: 'peanuts' });

  try {
    const result = await grab({
      platform: 'linux',
      home: path.join(fixture.root, '..'),
      extraDirs: [fixture.root],
      decrypt: false,
    });
    assert.equal(result.tokens.length, 0);
  } finally {
    fixture.cleanup();
  }
});

test('reports a permission error instead of throwing', { skip: process.platform === 'win32' }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dtg-deny-'));
  const root = path.join(base, 'Chrome');
  const storeDir = path.join(root, 'Default', 'Local Storage', 'leveldb');
  fs.mkdirSync(storeDir, { recursive: true });
  fs.writeFileSync(path.join(storeDir, '000003.log'), 'x');
  fs.chmodSync(storeDir, 0o000);

  try {
    const result = await grab({ platform: 'linux', home: base, extraDirs: [root] });
    assert.equal(result.tokens.length, 0);
    assert.equal(result.stores[0].error, 'permission denied');
    assert.match(result.warnings[0], /permission denied/);
  } finally {
    fs.chmodSync(storeDir, 0o700);
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('discovers every profile of a browser root', async () => {
  const token = makeToken();
  const fixture = makeStoreFixture({ plaintext: [token] });
  const second = path.join(fixture.root, 'Profile 1', 'Local Storage', 'leveldb');
  fs.mkdirSync(second, { recursive: true });
  fs.writeFileSync(path.join(second, '000004.log'), `\u0000\u0001token\u0001${makeToken('333333333333333333')}\u0000`);

  try {
    const result = await grab({
      platform: 'linux',
      home: path.join(fixture.root, '..'),
      extraDirs: [fixture.root],
      decrypt: false,
    });
    assert.equal(result.tokens.length, 2);
    assert.deepEqual(result.stores.map((store) => store.profile).sort(), ['Default', 'Profile 1']);
  } finally {
    fixture.cleanup();
  }
});
