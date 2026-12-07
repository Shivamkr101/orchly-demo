/**
 * Symmetric encryption for credentials we must be able to USE, not just check: a mail password or
 * refresh token has to be presented to the provider, so it cannot be hashed. The key lives outside the
 * database, so a leaked dump is not a set of working credentials. AES-256-GCM, so a tampered
 * ciphertext fails to open rather than decrypting to rubbish we would send on.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const IV_BYTES = 12; // GCM's standard nonce length
const TAG_BYTES = 16;
const KID_RE = /^[A-Za-z0-9_-]{1,16}$/;
const MIN_SECRET_LENGTH = 32;

interface Keyring {
  activeKid: string | null;
  keys: Map<string, Buffer>;
}

/**
 * SHA-256 of the secret gives a 32-byte key from a passphrase of any length, so operators are not
 * required to produce exactly 32 bytes of base64 by hand.
 */
const derive = (secret: string) => createHash('sha256').update(secret).digest();

let cached: { sig: string; ring: Keyring } | null = null;

/**
 * From the environment:
 *   SECRETS_ENCRYPTION_KEY            the active key (>= 32 chars). Optional.
 *   SECRETS_ENCRYPTION_KEY_ID         its id, default 'k2'.
 *   SECRETS_ENCRYPTION_PREVIOUS_KEYS  retired keys still accepted for reading: "kid:secret,kid:secret".
 *   OUTREACH_ENCRYPTION_KEY           always key 'k1'; the active key when SECRETS_ENCRYPTION_KEY is unset.
 * The key id travels with each value, so a rotation adds a key and old rows keep opening.
 */
function keyring(): Keyring {
  const env = process.env;
  const sig = [env.SECRETS_ENCRYPTION_KEY, env.SECRETS_ENCRYPTION_KEY_ID, env.SECRETS_ENCRYPTION_PREVIOUS_KEYS, env.OUTREACH_ENCRYPTION_KEY].join('\u0000');
  if (cached?.sig === sig) return cached.ring;

  const keys = new Map<string, Buffer>();
  let activeKid: string | null = null;

  const outreach = env.OUTREACH_ENCRYPTION_KEY;
  if (outreach && outreach.length >= MIN_SECRET_LENGTH) {
    keys.set('k1', derive(outreach));
    activeKid = 'k1';
  }
  for (const entry of (env.SECRETS_ENCRYPTION_PREVIOUS_KEYS ?? '').split(',')) {
    const i = entry.indexOf(':');
    if (i <= 0) continue;
    const kid = entry.slice(0, i).trim();
    const secret = entry.slice(i + 1).trim();
    if (KID_RE.test(kid) && secret.length >= MIN_SECRET_LENGTH) keys.set(kid, derive(secret));
  }
  const active = env.SECRETS_ENCRYPTION_KEY;
  if (active && active.length >= MIN_SECRET_LENGTH) {
    const kid = (env.SECRETS_ENCRYPTION_KEY_ID || 'k2').trim();
    if (!KID_RE.test(kid)) throw new Error('SECRETS_ENCRYPTION_KEY_ID must be 1-16 letters, digits, _ or -.');
    keys.set(kid, derive(active));
    activeKid = kid;
  }

  const ring = { activeKid, keys };
  cached = { sig, ring };
  return ring;
}

/** Lets a connect attempt fail early with a clear message. */
export function encryptionConfigured(): boolean {
  return keyring().activeKid !== null;
}

const b64url = (b: Buffer) => b.toString('base64url');

/**
 * Writes `v2.<kid>.<iv>.<ciphertext+tag>` (b64url); `v1.<iv>.<ciphertext+tag>` is the legacy outreach
 * format, key k1, no AAD. AAD binds a ciphertext to where it is stored ("secrets.secret_value:<row
 * id>"), so a value copied into another row fails to open instead of working there. A missing key is
 * a hard failure: falling back to a default key would make the encryption decorative.
 */
export function encryptSecret(plaintext: string, aad?: string): string {
  const { activeKid, keys } = keyring();
  if (!activeKid) {
    throw new Error(
      'No encryption key: set SECRETS_ENCRYPTION_KEY or OUTREACH_ENCRYPTION_KEY (at least 32 characters). Credentials cannot be stored without it.',
    );
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keys.get(activeKid)!, iv);
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  // Tag appended rather than stored separately: one field to carry, one thing to get wrong.
  return `v2.${activeKid}.${b64url(iv)}.${b64url(Buffer.concat([body, cipher.getAuthTag()]))}`;
}

function open(key: Buffer, ivPart: string, bodyPart: string, aad?: string): string {
  const raw = Buffer.from(bodyPart, 'base64url');
  if (raw.length < TAG_BYTES) throw new Error('Stored credential is truncated.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'));
  if (aad !== undefined) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
  return Buffer.concat([decipher.update(raw.subarray(0, raw.length - TAG_BYTES)), decipher.final()]).toString('utf8');
}

export function decryptSecret(stored: string, aad?: string): string {
  const parts = (stored ?? '').split('.');
  const { keys } = keyring();
  if (parts[0] === 'v1' && parts.length === 3 && parts[1] && parts[2]) {
    const k1 = keys.get('k1');
    if (!k1) throw new Error('OUTREACH_ENCRYPTION_KEY is not set, so this credential cannot be read.');
    return open(k1, parts[1], parts[2]);
  }
  if (parts[0] === 'v2' && parts.length === 4 && KID_RE.test(parts[1]) && parts[2] && parts[3]) {
    const key = keys.get(parts[1]);
    if (!key) throw new Error(`Encryption key "${parts[1]}" is not configured, so this credential cannot be read.`);
    return open(key, parts[2], parts[3], aad);
  }
  throw new Error('Stored credential is not in a format this build can read.');
}

const ENVELOPE_RE = /^(v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|v2\.[A-Za-z0-9_-]{1,16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

/** Does this stored value look like one of our envelopes (as opposed to a plaintext credential). */
export function isEncrypted(value: unknown): value is string {
  return typeof value === 'string' && ENVELOPE_RE.test(value);
}

/**
 * Read a stored credential during the rollout: envelopes are decrypted, anything else is legacy
 * plaintext and returned as is. Non-strings (null, undefined) pass through.
 */
export function openSecret<T>(value: T, aad?: string): T | string {
  return isEncrypted(value) ? decryptSecret(value, aad) : value;
}

/** Encrypt for storage. Idempotent: an existing envelope is kept as it is. */
export function sealSecret(value: string, aad?: string): string {
  return isEncrypted(value) ? value : encryptSecret(value, aad);
}

/**
 * The active key id plus the first 12 hex of SHA-256 over the raw key. It proves which key a
 * deployment holds (Vercel hides sensitive values) without revealing anything about the key.
 */
export function activeKeyFingerprint(): string | null {
  const raw = process.env.SECRETS_ENCRYPTION_KEY;
  const { activeKid } = keyring();
  if (!activeKid) return null;
  const source = raw && activeKid !== 'k1' ? raw : process.env.OUTREACH_ENCRYPTION_KEY ?? '';
  return `${activeKid}:${createHash('sha256').update(source).digest('hex').slice(0, 12)}`;
}
