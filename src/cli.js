#!/usr/bin/env node
/**
 * discord-token-grabber CLI
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

import { grab, validateAll } from './index.js';

const NAME = 'discord-token-grabber';
const VERSION = '2.0.0';

const USAGE = `
${NAME} ${VERSION}

Recover your own Discord tokens from local Discord / Chromium LevelDB stores.

Usage
  $ ${NAME} [options]

Options
  -d, --dir <path>        Extra user-data root (repeatable; may point at a
                          "Local Storage/leveldb" directory)
      --json              Machine-readable JSON on stdout
      --raw               One token per line, nothing else
      --mask              Hide the middle of every token
      --copy              Copy the tokens to the clipboard
      --validate          Ask the Discord API which tokens are still alive
      --no-decrypt        Skip os_crypt decryption (plaintext scan only)
      --password <pw>     Safe-storage password; skips the Keychain/secret prompt
  -v, --verbose           List every store that is scanned
  -h, --help              Show this help
  -V, --version           Show the version

Environment
  NO_COLOR=1              Disable colors
  SAFE_STORAGE_PASSWORD   Same as --password       

Exit codes
  0  at least one token found    1  nothing found    2  usage error
`;

const COLOR = process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
const paint = (/** @type {string} */ code, /** @type {string} */ text) =>
  COLOR ? `\u001b[${code}m${text}\u001b[0m` : text;
const dim = (t) => paint('2', t);
const bold = (t) => paint('1', t);
const cyan = (t) => paint('36', t);
const green = (t) => paint('32', t);
const red = (t) => paint('31', t);
const yellow = (t) => paint('33', t);

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  /** @type {{ dirs: string[], json: boolean, raw: boolean, mask: boolean, copy: boolean, validate: boolean, decrypt: boolean, password: string|null, verbose: boolean, help: boolean, version: boolean }} */
  const options = {
    dirs: [],
    json: false,
    raw: false,
    mask: false,
    copy: false,
    validate: false,
    decrypt: true,
    password: process.env.SAFE_STORAGE_PASSWORD ?? null,
    verbose: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '-h':
      case '--help':
        options.help = true;
        break;
      case '-V':
      case '--version':
        options.version = true;
        break;
      case '-d':
      case '--dir': {
        const value = argv[++i];
        if (!value) throw new Error('--dir needs a path');
        options.dirs.push(value);
        break;
      }
      case '--json':
        options.json = true;
        break;
      case '--raw':
        options.raw = true;
        break;
      case '--mask':
        options.mask = true;
        break;
      case '--copy':
        options.copy = true;
        break;
      case '--validate':
        options.validate = true;
        break;
      case '--no-decrypt':
        options.decrypt = false;
        break;
      case '--decrypt':
        options.decrypt = true;
        break;
      case '--password': {
        const value = argv[++i];
        if (!value) throw new Error('--password needs a value');
        options.password = value;
        break;
      }
      case '-v':
      case '--verbose':
        options.verbose = true;
        break;
      default:
        if (arg.startsWith('--dir=')) options.dirs.push(arg.slice(6));
        else if (arg.startsWith('--password=')) options.password = arg.slice(11);
        else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
        else options.dirs.push(arg);
    }
  }

  return options;
}

/** @param {string} token */
const maskToken = (token) => (token.length <= 16 ? token : `${token.slice(0, 8)}${'…'}${token.slice(-4)}`);

/** @param {string} token */
function copyToClipboard(token) {
  const commands =
    process.platform === 'darwin'
      ? [['pbcopy', []]]
      : process.platform === 'win32'
        ? [['clip.exe', []]]
        : [
            ['wl-copy', []],
            ['xclip', ['-selection', 'clipboard']],
          ];

  for (const [command, args] of commands) {
    try {
      execFileSync(command, args, { input: token, stdio: ['pipe', 'ignore', 'ignore'] });
      return command;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** @param {string} value @param {number} width */
const pad = (value, width) => value + ' '.repeat(Math.max(0, width - [...value].length));

/**
 * @param {import('./index.js').FoundToken[]} tokens
 */
function renderTable(tokens) {
  const rows = tokens.map((entry, index) => ({
    index: String(index + 1),
    app: entry.app,
    profile: entry.profile,
    userId: entry.userId,
    token: entry.token,
    note: entry.validation
      ? entry.validation.valid
        ? `@${entry.validation.username}${entry.validation.globalName ? ` (${entry.validation.globalName})` : ''}`
        : `invalid (${entry.validation.status ?? entry.validation.error ?? 'unknown'})`
      : entry.encrypted
        ? 'decrypted'
        : '',
  }));

  const width = (/** @type {keyof (typeof rows)[0]} */ key) =>
    Math.max(...rows.map((row) => [...row[key]].length), key.length);
  const appWidth = width('app');
  const profileWidth = width('profile');
  const lines = [];

  lines.push(
    dim(`${pad('#', 3)}  ${pad('APP', appWidth)}  ${pad('PROFILE', profileWidth)}  ${pad('USER ID', 18)}  TOKEN`)
  );

  for (const row of rows) {
    const note = row.note ? `  ${row.note.startsWith('@') ? green(row.note) : row.note.startsWith('invalid') ? red(row.note) : dim(row.note)}` : '';
    lines.push(
      `${dim(pad(row.index, 3))}  ${cyan(pad(row.app, appWidth))}  ${pad(row.profile, profileWidth)}  ${pad(row.userId, 18)}  ${bold(row.token)}${note}`
    );
  }

  return lines.join('\n');
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${red('error')} ${error instanceof Error ? error.message : String(error)}\n`);
    process.stderr.write(`Try "${NAME} --help".\n`);
    return 2;
  }

  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  const result = await grab({
    extraDirs: options.dirs,
    decrypt: options.decrypt,
    password: options.password,
    onProgress: (message) => {
      if (options.verbose && !options.json) process.stderr.write(`${dim(`› ${message}`)}\n`);
    },
  });

  const quiet = options.json || options.raw;

  if (options.verbose && !quiet) {
    for (const store of result.stores) {
      const status = store.error ? red(`skipped (${store.error})`) : `${store.files} file(s)`;
      process.stderr.write(`${dim('›')} ${pad(store.app, 18)} ${pad(store.profile, 16)} ${status}\n`);
    }
  }

  for (const warning of result.warnings) {
    if (!quiet) process.stderr.write(`${yellow('!')} ${dim(warning)}\n`);
  }

  if (options.validate && result.tokens.length > 0) {
    if (!quiet) process.stderr.write(`${dim('› validating tokens with the Discord API...')}\n`);
    await validateAll(result.tokens);
  }

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          found: result.tokens.length,
          stores: result.stores,
          tokens: result.tokens.map((entry) => ({
            token: entry.token,
            kind: entry.kind,
            userId: entry.userId,
            app: entry.app,
            profile: entry.profile,
            encrypted: entry.encrypted,
            ...(entry.validation ? { validation: entry.validation } : {}),
          })),
          warnings: result.warnings,
        },
        null,
        2
      )}\n`
    );
  } else if (options.raw) {
    for (const entry of result.tokens) process.stdout.write(`${entry.token}\n`);
  } else if (result.tokens.length === 0) {
    process.stdout.write(`${yellow('No token found.')}\n`);
    if (!options.verbose) process.stdout.write(`${dim(`Scanned ${result.stores.length} store(s). Run with --verbose to see them.`)}\n`);
    if (process.platform === 'darwin') {
      process.stdout.write(
        `${dim('macOS: if a store was skipped with "permission denied", give your terminal Full Disk Access.')}\n`
      );
    }
  } else {
    const shown = options.mask
      ? result.tokens.map((entry) => ({ ...entry, token: maskToken(entry.token) }))
      : result.tokens;

    process.stdout.write(`${renderTable(shown)}\n`);
    process.stdout.write(
      `\n${green(`${result.tokens.length} token(s)`)} ${dim(`in ${result.stores.length} store(s)`)}\n`
    );
    process.stdout.write(`${dim('Never share a token: it is a full login to that account.')}\n`);

    if (options.copy) {
      const tokens = result.tokens.map((entry) => entry.token);
      const command = copyToClipboard(tokens.join('\n'));
      process.stdout.write(
        command
          ? `${dim(`Copied to the clipboard (${command}).`)}\n`
          : `${yellow('No clipboard tool found.')}\n`
      );
    }
  }

  if (result.tokens.length > 0 && !options.verbose && !quiet) {
    const files = result.stores.reduce((sum, store) => sum + store.files, 0);
    process.stderr.write(`${dim(`${result.stores.length} store(s), ${files} LevelDB file(s) scanned.`)}\n`);
  }

  return result.tokens.length > 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${red('fatal')} ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 2;
  });
