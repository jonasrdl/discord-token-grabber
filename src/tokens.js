/**
 * Token recognition and validation.
 *
 * Discord tokens come in two shapes:
 *   classic : <b64url(user id)>.<b64url(6)>.<b64url(hmac)>    (24.6.27 .. 28.6.40)
 *   mfa     : mfa.<b64url(user id + timestamp + hmac)>        (80 .. 110 chars)
 *
 * Both start with a base64url encoded user id, i.e. ASCII digits. Decoding the
 * first 24 characters and requiring 15+ digits removes virtually every false
 * positive a plain regex would produce.
 */

// Lookarounds keep us from slicing tokens out of a longer base64url run.
const CLASSIC = /(?<![\p{L}\p{N}_-])[A-Za-z\d_-]{23,28}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,40}(?![\p{L}\p{N}_-])/gu;
const MFA = /(?<![\p{L}\p{N}_-])mfa\.[A-Za-z\d_-]{80,110}(?![\p{L}\p{N}_-])/gu;

/** Length of a discord snowflake id, in decimal digits. */
const MIN_ID_DIGITS = 15;
const MAX_ID_DIGITS = 21;

/**
 * Extract the user id encoded in a token, or null when the string is not a
 * structurally valid Discord token.
 *
 * @param {string} token
 * @returns {string|null}
 */
export function userIdFromToken(token) {
  if (typeof token !== 'string' || token.length < 30) return null;

  const payload = token.startsWith('mfa.') ? token.slice(4) : token.split('.')[0];
  if (payload.length < 24) return null;

  // base64url -> base64, decode just the head (24 chars === 18 bytes).
  const head = payload.slice(0, 24).replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Buffer.from(head, 'base64');
  if (bytes.length < 12) return null;

  const match = bytes.toString('latin1').match(/^\d+/);
  if (!match) return null;

  const digits = match[0];
  if (digits.length < MIN_ID_DIGITS || digits.length > MAX_ID_DIGITS) return null;

  return digits;
}

/**
 * Find every structurally valid token inside a chunk of text.
 *
 * @param {string} text
 * @returns {Array<{ token: string, kind: 'classic'|'mfa', userId: string }>}
 */
export function extractTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return [];

  const found = new Map();

  for (const match of text.matchAll(MFA)) {
    const token = match[0];
    const userId = userIdFromToken(token);
    if (userId) found.set(token, { token, kind: 'mfa', userId });
  }

  for (const match of text.matchAll(CLASSIC)) {
    const token = match[0];
    const userId = userIdFromToken(token);
    if (userId) found.set(token, { token, kind: 'classic', userId });
  }

  return [...found.values()];
}

/** @param {string} value */
export function isToken(value) {
  return userIdFromToken(value) !== null;
}

/**
 * True when the store looks like it contains Chromium "os_crypt" ciphertext.
 * Such values start with the version marker `v10` or `v11`.
 *
 * @param {string} text
 */
export function hasEncryptedValues(text) {
  return typeof text === 'string' && (text.includes('v10') || text.includes('v11'));
}
