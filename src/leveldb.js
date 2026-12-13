/**
 * Reading LevelDB local storage without locking out the running browser.
 *
 * Chromium (and Electron, so Discord) writes `*.log` and `*.ldb` files into
 * "<profile>/Local Storage/leveldb". On Windows those files are opened with a
 * share mode that blocks plain reads, so every file is first copied to a temp
 * directory and read from there; a direct read is the fallback.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const STORE_FILE = /\.(log|ldb)$/i;

/**
 * @param {string} dir
 * @returns {string[]} absolute paths of the LevelDB files, newest last
 */
export function listStoreFiles(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    const err = new Error(`${dir}: ${error.code === 'EPERM' || error.code === 'EACCES' ? 'permission denied' : error.message}`);
    // @ts-ignore - carry the code for callers
    err.code = error.code;
    throw err;
  }

  return names
    .filter((name) => STORE_FILE.test(name))
    .map((name) => path.join(dir, name))
    .filter((file) => {
      try {
        return fs.statSync(file).size > 0;
      } catch {
        return false;
      }
    });
}

/**
 * Read every LevelDB file of one store as latin1 (byte-preserving) text.
 *
 * @param {string} dir
 * @param {{ copy?: boolean }} [options]
 * @returns {{ files: Array<{ name: string, size: number, text?: string, error?: string }> }}
 */
export function readStore(dir, options = {}) {
  const { copy = true } = options;
  const paths = listStoreFiles(dir);
  const files = [];

  let tmpDir = null;
  const cleanup = () => {
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      tmpDir = null;
    }
  };

  try {
    for (const file of paths) {
      const name = path.basename(file);
      const size = fs.statSync(file).size;

      if (copy) {
        try {
          tmpDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'dtg-'));
          const snapshot = path.join(tmpDir, `${files.length}-${name}`);
          fs.copyFileSync(file, snapshot);
          files.push({ name, size, text: fs.readFileSync(snapshot, 'latin1') });
          continue;
        } catch {
          /* fall through to a direct read */
        }
      }

      try {
        files.push({ name, size, text: fs.readFileSync(file, 'latin1') });
      } catch (error) {
        files.push({ name, size, error: /** @type {NodeJS.ErrnoException} */ (error).code ?? 'EIO' });
      }
    }
  } finally {
    cleanup();
  }

  return { files };
}
