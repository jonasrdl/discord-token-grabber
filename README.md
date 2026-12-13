# discord-token-grabber

Recover **your own** Discord tokens from the local LevelDB storages that Discord and your
browsers keep on disk. Zero dependencies, no build step, works on macOS, Windows and Linux.

Discord runs on Electron, so the token of the logged-in session is stored as a Chromium
localStorage value — under `Local Storage/leveldb` in the app's user-data directory. The
same is true when you use Discord in the browser. This tool reads those stores and prints
the tokens it finds.

> **Educational purposes only.** Only ever run this on your own machine and your own
> profiles. A token is a complete login to the account it belongs to.

## Why the rewrite

The 1.x version pointed at a TypeScript build that did not exist, ran the same regex three
times (once per platform), mis-built the Linux paths, and only found plaintext values — since
Chrome 80 Chromium encrypts every localStorage value (`v10`/`v11` + AES), so on a current
install it found nothing at all. 2.0 is a dependency-free Node CLI that handles both cases.

## Requirements

Node.js **18 or newer**. Nothing else — no `npm install`, no `npm run build`.

## Usage

Run it straight from GitHub:

```bash
npx github:jonasrdl/discord-token-grabber
```

Or clone it:

```bash
git clone https://github.com/jonasrdl/discord-token-grabber
cd discord-token-grabber
node src/cli.js
```

Example output:

```
#    APP     PROFILE  USER ID             TOKEN
1    Discord default  447261345123456789  NDQ3MjYxMzQ1MTIzNDU2Nzg5.Gh3xYk.kkkkkkkkkkkkkkkkkkkk
2    Chrome  Default  112233445566778899  MTEyMjMzNDQ1NTY2Nzc4ODk5.Gh3xYk.kkkkkkkkkkkkkkkkkkkk  decrypted

2 token(s) in 3 store(s)
Never share a token: it is a full login to that account.
```

### Options

| Option | Description |
| --- | --- |
| `-d, --dir <path>` | Extra user-data root, repeatable. May point at a `Local Storage/leveldb` directory |
| `--json` | Machine-readable JSON on stdout (store list, warnings, tokens) |
| `--raw` | One token per line, nothing else |
| `--mask` | Hide the middle of each token |
| `--copy` | Copy the tokens to the clipboard (`pbcopy` / `clip.exe` / `wl-copy` / `xclip`) |
| `--validate` | Ask the Discord API which tokens are still alive and print the username |
| `--no-decrypt` | Plaintext scan only, skip `os_crypt` decryption |
| `--password <pw>` | Safe-storage password; skips the Keychain / secret-service prompt |
| `-v, --verbose` | List every store that is scanned |
| `-h, --help`, `-V, --version` | Help and version |

Environment: `NO_COLOR=1` disables colors, `SAFE_STORAGE_PASSWORD` equals `--password`.

Exit codes: `0` at least one token found, `1` nothing found, `2` usage error — handy in scripts:

```bash
TOKEN=$(node src/cli.js --raw | head -n1) && curl -H "Authorization: $TOKEN" \
  https://discord.com/api/v10/users/@me
```

`--validate` is the only code path that touches the network.

## Supported stores

| App | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Discord / Canary / PTB / Development | ✓ | ✓ | ✓ (+ Flatpak) |
| Chrome, Chromium, Brave, Edge, Vivaldi, Yandex, Opera, Opera GX | ✓ | ✓ | ✓ (+ Snap) |
| Arc | — | ✓ | — |

Every profile inside a browser's user-data root is scanned (`Default`, `Profile 1..n`,
`Guest Profile`), not just `Default`.

## How it works

1. **Path discovery** — a table of user-data roots per platform (`%APPDATA%`,
   `~/Library/Application Support`, `~/.config`, plus Flatpak/Snap paths), each expanded to
   its LevelDB directories.
2. **Reading without locking** — every `*.log` / `*.ldb` file is copied to a temp directory
   first, because Windows keeps them locked while the app is running.
3. **Token grammar** — two shapes are recognised:

   | Shape | Example | Layout |
   | --- | --- | --- |
   | classic | `MjQ0…Gh3xYk.kkkk…` | `b64url(user id)` . `b64url(6)` . `b64url(hmac)` |
   | mfa | `mfa.MjQ0…` | `mfa.` + `b64url(user id + timestamp + hmac)` |

   Every candidate is structurally validated: the first 24 characters are base64url-decoded
   and must yield the ASCII digits of a Discord snowflake (15–21 digits). That single check
   removes essentially all regex false positives.
4. **Decryption** — Chromium writes `v10`/`v11` prefixed ciphertext. The tool resolves the
   safe-storage key and decrypts:

   | Platform | Cipher | Key |
   | --- | --- | --- |
   | macOS / Linux | AES-128-CBC, IV = 16 spaces | PBKDF2-SHA1(password, `saltysalt`, 1003, 16) |
   | Windows | AES-256-GCM, 12-byte nonce, 16-byte tag | DPAPI-unwrapped `os_crypt.encrypted_key` from `Local State` |

   The LevelDB record format is not parsed; marker positions are probed with plausible value
   lengths and only plaintext that passes the token grammar is accepted. Because CBC is
   prefix-stable, the longest valid match per blob wins.

## Platform notes

**macOS** — `~/Library/Application Support/...` of browsers is protected by TCC. If a store
is reported as `permission denied`, give your terminal (or IDE) *Full Disk Access* under
System Settings → Privacy & Security. The safe-storage password lives in the login Keychain;
reading it triggers a one-time "allow access" prompt. Pass `--password <pw>` to skip it.

**Windows** — no prompt: the key is unwrapped through DPAPI for the current user, so it only
works for the account that owns the profile.

**Linux** — the key comes from the freedesktop secret service (`secret-tool`, GNOME Keyring /
KWallet). Without a keyring, Chromium's own fallback password `peanuts` is used.

## Development

```bash
npm test          # node:test, no dependencies, no fixtures on disk
node src/cli.js --help
```

```
src/
  cli.js       argument parsing, table/JSON/raw output, clipboard
  index.js     grab() / validateAll() — the library API
  paths.js     per-platform user-data roots and profile discovery
  leveldb.js   snapshot-and-read LevelDB files
  tokens.js    token grammar, user-id validation, encryption marker detection
  crypto.js    os_crypt decryption (CBC / GCM) and key resolution
  discord.js   optional /users/@me validation
test/          unit + CLI integration tests (fixtures generated at runtime)
```

The library API:

```js
import { grab, validateAll } from 'discord-token-grabber';

const { tokens, warnings } = await grab({ decrypt: true });
await validateAll(tokens);
console.log(tokens);
```

## License

MIT
