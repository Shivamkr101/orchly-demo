import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCipheriv, createHash, randomBytes } from 'crypto';
import { decryptSecret, encryptSecret, encryptionConfigured, isEncrypted, openSecret, sealSecret } from '../secret-box';
import {
  openConnection,
  openOAuthData,
  openSecretValue,
  sealConfig,
  sealOAuthData,
  sealSecretRow,
  secretHash,
} from '../connection-secrets';

const K1 = 'outreach-key-outreach-key-outreach-key-0001';
const K2 = 'secrets-key-secrets-key-secrets-key-000002';
const K3 = 'rotated-key-rotated-key-rotated-key-0000003';
const ENV_KEYS = ['OUTREACH_ENCRYPTION_KEY', 'SECRETS_ENCRYPTION_KEY', 'SECRETS_ENCRYPTION_KEY_ID', 'SECRETS_ENCRYPTION_PREVIOUS_KEYS'] as const;
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

/** A v1 value exactly as the previous build wrote it. */
function legacyV1(plaintext: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', createHash('sha256').update(secret).digest(), iv);
  const body = Buffer.concat([c.update(plaintext, 'utf8'), c.final(), c.getAuthTag()]);
  return `v1.${iv.toString('base64url')}.${body.toString('base64url')}`;
}

describe('secret-box keyring', () => {
  it('falls back to OUTREACH_ENCRYPTION_KEY as k1, so nothing new is needed to deploy', () => {
    process.env.OUTREACH_ENCRYPTION_KEY = K1;
    const v = encryptSecret('hello');
    expect(v.startsWith('v2.k1.')).toBe(true);
    expect(decryptSecret(v)).toBe('hello');
  });

  it('uses SECRETS_ENCRYPTION_KEY when set and still reads k1 and v1 values', () => {
    process.env.OUTREACH_ENCRYPTION_KEY = K1;
    const oldV2 = encryptSecret('old');
    const oldV1 = legacyV1('older', K1);
    process.env.SECRETS_ENCRYPTION_KEY = K2;
    const v = encryptSecret('new');
    expect(v.startsWith('v2.k2.')).toBe(true);
    expect(decryptSecret(v)).toBe('new');
    expect(decryptSecret(oldV2)).toBe('old');
    expect(decryptSecret(oldV1)).toBe('older');
  });

  it('rotates: a retired key in SECRETS_ENCRYPTION_PREVIOUS_KEYS still opens', () => {
    process.env.SECRETS_ENCRYPTION_KEY = K2;
    const v = encryptSecret('rotating');
    process.env.SECRETS_ENCRYPTION_KEY = K3;
    process.env.SECRETS_ENCRYPTION_KEY_ID = 'k3';
    process.env.SECRETS_ENCRYPTION_PREVIOUS_KEYS = `k2:${K2}`;
    expect(encryptSecret('x').startsWith('v2.k3.')).toBe(true);
    expect(decryptSecret(v)).toBe('rotating');
    delete process.env.SECRETS_ENCRYPTION_PREVIOUS_KEYS;
    expect(() => decryptSecret(v)).toThrow(/"k2" is not configured/);
  });

  it('binds AAD: the same ciphertext does not open under another label', () => {
    process.env.SECRETS_ENCRYPTION_KEY = K2;
    const v = encryptSecret('tok', 'secrets.secret_value:a');
    expect(decryptSecret(v, 'secrets.secret_value:a')).toBe('tok');
    expect(() => decryptSecret(v, 'secrets.secret_value:b')).toThrow();
    expect(() => decryptSecret(v)).toThrow();
  });

  it('refuses to encrypt without a key and reports it', () => {
    expect(encryptionConfigured()).toBe(false);
    expect(() => encryptSecret('x')).toThrow(/No encryption key/);
    process.env.OUTREACH_ENCRYPTION_KEY = 'too-short';
    expect(encryptionConfigured()).toBe(false);
  });

  it('detects tampering', () => {
    process.env.SECRETS_ENCRYPTION_KEY = K2;
    const v = encryptSecret('value');
    const parts = v.split('.');
    const body = Buffer.from(parts[3], 'base64url');
    body[0] ^= 1;
    parts[3] = body.toString('base64url');
    expect(() => decryptSecret(parts.join('.'))).toThrow();
  });

  it('dual-read: plaintext passes through, envelopes open, sealing is idempotent', () => {
    process.env.SECRETS_ENCRYPTION_KEY = K2;
    expect(openSecret('ya29.plain-token')).toBe('ya29.plain-token');
    expect(openSecret(null)).toBeNull();
    expect(isEncrypted('xoxb-123')).toBe(false);
    const sealed = sealSecret('abc', 'label');
    expect(isEncrypted(sealed)).toBe(true);
    expect(sealSecret(sealed, 'label')).toBe(sealed);
    expect(openSecret(sealed, 'label')).toBe('abc');
  });
});

describe('connection-secrets', () => {
  beforeEach(() => {
    process.env.SECRETS_ENCRYPTION_KEY = K2;
  });

  it('seals only token fields of oauth_data and leaves metadata queryable', () => {
    const stored = sealOAuthData({ access_token: 'at', refresh_token: 'rt', team_id: 'T123', issued_at: 5, expires_in: 3600 });
    expect(isEncrypted(stored.access_token)).toBe(true);
    expect(isEncrypted(stored.refresh_token)).toBe(true);
    expect(stored.team_id).toBe('T123');
    expect(stored.issued_at).toBe(5);
    expect(openOAuthData(stored)).toEqual({ access_token: 'at', refresh_token: 'rt', team_id: 'T123', issued_at: 5, expires_in: 3600 });
  });

  it('a token copied into another field does not open there', () => {
    const stored = sealOAuthData({ access_token: 'at' });
    expect(() => openOAuthData({ refresh_token: stored.access_token })).toThrow();
  });

  it('opens a whole row, mixed plaintext and sealed, without touching other columns', () => {
    const row = {
      id: 'c1',
      provider: 'webflow',
      oauth_data: { access_token: 'legacy-plain' },
      config: sealConfig({ admin_api_key: 'k:v', site_url: 'https://x.test' }),
    };
    expect(row.config.site_url).toBe('https://x.test');
    const open = openConnection(row);
    expect(open.oauth_data.access_token).toBe('legacy-plain');
    expect(open.config.admin_api_key).toBe('k:v');
    expect(open.id).toBe('c1');
    expect(openConnection(null)).toBeNull();
  });

  it('sealSecretRow binds to the row id and carries the plaintext hash and issued flag', () => {
    const row = sealSecretRow('orchly_cf_abc', '11111111-1111-1111-1111-111111111111');
    expect(isEncrypted(row.secret_value)).toBe(true);
    expect(row.secret_hash).toBe(secretHash('orchly_cf_abc'));
    expect(row.issued_key).toBe(true);
    expect(openSecretValue(row.id, row.secret_value)).toBe('orchly_cf_abc');
    expect(() => openSecretValue('22222222-2222-2222-2222-222222222222', row.secret_value)).toThrow();
    expect(sealSecretRow('sk-third-party').issued_key).toBe(false);
    expect(openSecretValue('x', 'plain')).toBe('plain');
    expect(openSecretValue('x', null)).toBeNull();
  });
});
