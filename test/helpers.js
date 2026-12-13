import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** A structurally valid token for a given user id. */
export function makeToken(userId = '123456789012345678') {
  return `${Buffer.from(userId, 'latin1').toString('base64url')}.Gh3xYk.${'k'.repeat(38)}`;
}

/** Mirrors deriveKey() in src/crypto.js. */
export function legacyKey(password) {
  return pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
}

/**
 * Create a throwaway Chromium-like user-data root with a LevelDB store.
 *
 * @param {{ plaintext?: string[], encrypted?: string[], password?: string, files?: number }} [options]
 * @returns {{ root: string, storeDir: string, cleanup: () => void }}
 */
export function makeStoreFixture(options = {}) {
  const { plaintext = [], encrypted = [], password = 'peanuts', files = 1 } = options;
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dtg-fixture-'));
  const root = path.join(base, 'Chrome');
  const storeDir = path.join(root, 'Default', 'Local Storage', 'leveldb');
  fs.mkdirSync(storeDir, { recursive: true });

  const record = (value) => `\u0000\u0001token\u0001${value}\u0000`;
  const chunks = [];

  for (const token of plaintext) chunks.push(record(token));

  for (const token of encrypted) {
    const cipher = createCipheriv('aes-128-cbc', legacyKey(password), Buffer.alloc(16, 0x20));
    const payload = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    chunks.push(record(`v10${payload.toString('latin1')}`));
  }

  const perFile = Math.max(1, Math.ceil(chunks.length / files));
  for (let i = 0; i < files; i++) {
    const name = `00000${i + 1}.${i === files - 1 ? 'log' : 'ldb'}`;
    const body = chunks.slice(i * perFile, (i + 1) * perFile).join('') || '\u0000noise';
    fs.writeFileSync(path.join(storeDir, name), Buffer.from(`${body}\u0000MANIFEST-000001`, 'latin1'));
  }

  return {
    root,
    storeDir,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}
