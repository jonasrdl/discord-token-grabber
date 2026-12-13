import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { makeToken, makeStoreFixture } from './helpers.js';

const run = promisify(execFile);
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.js');

test('--json prints the found token and exits 0', async () => {
  const token = makeToken();
  const fixture = makeStoreFixture({ plaintext: [token] });

  try {
    const { stdout } = await run(process.execPath, [CLI, '--json', '--dir', fixture.root, '--no-decrypt']);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.found, 1);
    assert.equal(parsed.tokens[0].token, token);
    assert.equal(parsed.tokens[0].app, 'custom');
  } finally {
    fixture.cleanup();
  }
});

test('--raw prints only tokens', async () => {
  const token = makeToken();
  const fixture = makeStoreFixture({ plaintext: [token], files: 2 });

  try {
    const { stdout } = await run(process.execPath, [CLI, '--raw', '--dir', fixture.storeDir, '--no-decrypt']);
    assert.deepEqual(stdout.trim().split('\n'), [token]);
  } finally {
    fixture.cleanup();
  }
});

test('exits 1 when nothing is found', async () => {
  const fixture = makeStoreFixture({ plaintext: [] });

  await assert.rejects(
    () => run(process.execPath, [CLI, '--raw', '--dir', fixture.root, '--no-decrypt']),
    (error) => error.code === 1
  );
  fixture.cleanup();
});

test('exits 2 on an unknown option', async () => {
  await assert.rejects(
    () => run(process.execPath, [CLI, '--nope']),
    (error) => error.code === 2
  );
});

test('--help documents the flags', async () => {
  const { stdout } = await run(process.execPath, [CLI, '--help']);
  assert.match(stdout, /--validate/);
  assert.match(stdout, /--no-decrypt/);
});
