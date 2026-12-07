// API key generation and hashing for the public API and MCP. Keys are high-entropy random tokens, so
// one SHA-256 is the right (and fast) check; no bcrypt. The secret is shown once at creation and only
// the hash and a display prefix are stored. Format: `obk_live_<32 url-safe base64 chars>`.

import { createHash, randomBytes } from 'crypto';

export type KeyEnv = 'live' | 'test';

export interface GeneratedKey {
  /** The full secret — return to the user ONCE, never stored. */
  secret: string;
  /** Stored display prefix, e.g. "obk_live_a1b2". */
  prefix: string;
  /** sha256(secret) hex — stored in api_keys.key_hash. */
  hash: string;
}

const SECRET_LEN = 32; // url-safe base64 chars after the prefix

/** Mint a new API key. */
export function generateApiKey(env: KeyEnv = 'live'): GeneratedKey {
  const random = randomBytes(32).toString('base64url').slice(0, SECRET_LEN);
  const secret = `obk_${env}_${random}`;
  return { secret, prefix: displayPrefix(secret), hash: hashApiKey(secret) };
}

/** sha256 hex of a secret — used both at creation and on every verification. */
export function hashApiKey(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

/** The portion safe to store/show for identification: `obk_live_` + first 4 random chars. */
function displayPrefix(secret: string): string {
  // obk_live_XXXX  → keep scheme/env + 4 chars
  const m = secret.match(/^(obk_(?:live|test)_)(.{0,4})/);
  return m ? `${m[1]}${m[2]}` : secret.slice(0, 12);
}
