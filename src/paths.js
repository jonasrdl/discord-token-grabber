/**
 * Where Discord and the Chromium browsers keep their LevelDB local storage.
 *
 * Every entry carries the metadata needed later to decrypt `os_crypt` values:
 * the macOS Keychain service name and the Linux secret-service application id.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * @typedef {object} StoreLocation
 * @property {string} app        Display name, e.g. "Discord Canary"
 * @property {string} root       User-data root (contains "Local Storage")
 * @property {string} keychain   macOS Keychain service for the safe-storage secret
 * @property {string} secretApp  Linux secret-service application id
 */

/** Discord desktop builds: [display name, directory, keychain service]. */
export const DISCORD_APPS = [
  ['Discord', 'discord', 'Discord Safe Storage'],
  ['Discord Canary', 'discordcanary', 'Discord Canary Safe Storage'],
  ['Discord PTB', 'discordptb', 'Discord PTB Safe Storage'],
  ['Discord Development', 'discorddevelopment', 'Discord Development Safe Storage'],
];

/**
 * Chromium-family browsers: [display name, macOS/Windows dir, Linux dir, keychain service, secret app].
 * `null` means the variant is not present on that platform family.
 */
export const CHROMIUM_APPS = [
  ['Google Chrome', 'Google/Chrome', 'google-chrome', 'Chrome Safe Storage', 'chrome'],
  ['Chromium', 'Chromium', 'chromium', 'Chromium Safe Storage', 'chromium'],
  ['Brave', 'BraveSoftware/Brave-Browser', 'BraveSoftware/Brave-Browser', 'Brave Safe Storage', 'brave'],
  ['Microsoft Edge', 'Microsoft Edge', 'microsoft-edge', 'Microsoft Edge Safe Storage', 'microsoft-edge'],
  ['Vivaldi', 'Vivaldi', 'vivaldi', 'Vivaldi Safe Storage', 'vivaldi'],
  ['Yandex', 'Yandex/YandexBrowser', 'yandex-browser', 'Yandex Safe Storage', 'yandex-browser'],
  ['Opera', 'com.operasoftware.Opera', 'opera', 'Opera Safe Storage', 'opera'],
  ['Opera GX', 'com.operasoftware.OperaGX', 'opera-gx', 'Opera GX Safe Storage', 'opera-gx'],
  ['Arc', 'Arc/User Data', null, 'Arc Safe Storage', null],
];

/** @param {string} p */
function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {string} app
 * @param {string} root
 * @param {string} keychain
 * @param {string} secretApp
 * @returns {StoreLocation}
 */
const entry = (app, root, keychain, secretApp) => ({ app, root, keychain, secretApp });

/**
 * @param {'win32'|'darwin'|'linux'|string} platform
 * @param {Record<string, string|undefined>} env
 * @param {string} home
 * @returns {StoreLocation[]}
 */
export function getStoreLocations(platform = process.platform, env = process.env, home = os.homedir()) {
  /** @type {StoreLocation[]} */
  const locations = [];

  for (const [app, dir, keychain] of DISCORD_APPS) {
    const secretApp = dir;
    if (platform === 'win32' && env.APPDATA) {
      locations.push(entry(app, path.join(env.APPDATA, dir), keychain, secretApp));
    } else if (platform === 'darwin') {
      locations.push(entry(app, path.join(home, 'Library', 'Application Support', dir), keychain, secretApp));
    } else if (platform === 'linux') {
      locations.push(entry(app, path.join(home, '.config', dir), keychain, secretApp));
      locations.push(entry(app, path.join(home, '.var', 'app', `com.discordapp.${dir}`, 'config', dir), keychain, secretApp));
    }
  }

  for (const [app, macWinDir, linuxDir, keychain, secretApp] of CHROMIUM_APPS) {
    if (platform === 'win32' && env.LOCALAPPDATA && macWinDir) {
      locations.push(entry(app, path.join(env.LOCALAPPDATA, macWinDir, 'User Data'), keychain, secretApp));
    } else if (platform === 'darwin' && macWinDir) {
      locations.push(entry(app, path.join(home, 'Library', 'Application Support', macWinDir), keychain, secretApp));
    } else if (platform === 'linux' && linuxDir) {
      locations.push(entry(app, path.join(home, '.config', linuxDir), keychain, secretApp));
      locations.push(entry(app, path.join(home, 'snap', 'chromium', 'common', 'chromium'), keychain, secretApp));
    }
  }

  if (platform === 'win32' && env.APPDATA) {
    // Opera keeps its profile in %APPDATA%\Opera Software\Opera <variant>.
    locations.push(entry('Opera', path.join(env.APPDATA, 'Opera Software', 'Opera Stable'), 'Opera Safe Storage', 'opera'));
    locations.push(entry('Opera GX', path.join(env.APPDATA, 'Opera Software', 'Opera GX Stable'), 'Opera GX Safe Storage', 'opera-gx'));
  }

  // De-duplicate by resolved root (Opera/Chromium overlap on Linux, flatpak/snap on Windows).
  const seen = new Set();
  return locations.filter((location) => {
    const key = path.resolve(location.root);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Resolve every profile that actually contains a LevelDB local storage inside
 * a user-data root: `Default`, `Profile 1..n`, `Guest Profile`, and Electron
 * roots that put the store directly next to the profile.
 *
 * @param {string} root
 * @returns {Array<{ profile: string, dir: string }>}
 */
export function findLocalStorageDirs(root) {
  const results = [];
  const direct = path.join(root, 'Local Storage', 'leveldb');
  if (isDir(direct)) results.push({ profile: 'default', dir: direct });

  let children;
  try {
    children = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    // macOS TCC can deny listing the user-data root itself. stat() still works,
    // so fall back to the profile names every Chromium build uses.
    for (const profile of ['Default', 'Profile 1', 'Guest Profile']) {
      const candidate = path.join(root, profile, 'Local Storage', 'leveldb');
      if (isDir(candidate)) results.push({ profile, dir: candidate });
    }
  }

  for (const child of children ?? []) {
    if (!child.isDirectory()) continue;
    const candidate = path.join(root, child.name, 'Local Storage', 'leveldb');
    if (isDir(candidate)) results.push({ profile: child.name, dir: candidate });
  }

  // `--dir` may point straight at a LevelDB directory.
  if (results.length === 0) {
    try {
      if (fs.readdirSync(root).some((name) => /\.(log|ldb)$/i.test(name))) {
        results.push({ profile: 'custom', dir: root });
      }
    } catch {
      /* ignore */
    }
  }

  return results;
}

/**
 * Locations that exist on this machine, with their LevelDB directories resolved.
 *
 * @param {{ platform?: string, env?: Record<string,string|undefined>, home?: string, extraDirs?: string[] }} [options]
 */
export function resolveStores(options = {}) {
  const { platform = process.platform, env = process.env, home = os.homedir(), extraDirs = [] } = options;

  const roots = getStoreLocations(platform, env, home);
  for (const dir of extraDirs) {
    roots.push(entry('custom', path.resolve(dir), 'Chrome Safe Storage', 'chrome'));
  }

  const stores = [];
  for (const location of roots) {
    if (!isDir(location.root)) continue;
    for (const { profile, dir } of findLocalStorageDirs(location.root)) {
      stores.push({ ...location, profile, dir });
    }
  }
  return stores;
}
