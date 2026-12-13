/**
 * Optional token check against the Discord API.
 * Calling this is a real request with the token, so it is strictly opt-in
 * (`--validate`) and runs one token at a time.
 */

const API = 'https://discord.com/api/v10/users/@me';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * @typedef {object} ValidationResult
 * @property {boolean} valid
 * @property {number} [status]
 * @property {string} [id]
 * @property {string} [username]
 * @property {string} [globalName]
 * @property {string} [error]
 */

/**
 * @param {string} token
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<ValidationResult>}
 */
export async function validateToken(token, { timeoutMs = 10_000 } = {}) {
  if (typeof fetch !== 'function') return { valid: false, error: 'fetch unavailable (Node < 18)' };

  try {
    const response = await fetch(API, {
      headers: {
        Authorization: token,
        'User-Agent': USER_AGENT,
        Accept: '*/*',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status === 200) {
      const user = await response.json();
      return {
        valid: true,
        status: 200,
        id: user.id,
        username: user.username,
        globalName: user.global_name ?? undefined,
      };
    }

    return { valid: false, status: response.status };
  } catch (error) {
    return { valid: false, error: error instanceof Error ? error.message : String(error) };
  }
}
