/**
 * Where integration credentials live and how they are sealed: token fields of connections.oauth_data
 * (metadata such as Slack's team_id stays readable because it is filtered on), the few keys kept in
 * connections.config, and secrets.secret_value. Reads accept an envelope or legacy plaintext; writes
 * always seal. Server-only.
 */
import { createHash, randomUUID } from 'crypto';
import { encryptionConfigured, openSecret, sealSecret } from './secret-box';

/**
 * Seal only once SECRETS_ENCRYPTION_KEY is set. Edge functions read these same columns, and the
 * key has to exist in both Vercel and Supabase before anything is sealed, or a function would meet
 * ciphertext it cannot open. Until then values stay plaintext and dual-read copes (docs/platform/secrets.md).
 */
function seal(value: string, aad: string): string {
  if (!process.env.SECRETS_ENCRYPTION_KEY || !encryptionConfigured()) return value;
  return sealSecret(value, aad);
}

export const OAUTH_SECRET_FIELDS = ['access_token', 'refresh_token', 'id_token', 'api_key'] as const;

export const CONFIG_SECRET_FIELDS = [
  'api_key',
  'apiKey',
  'api_token',
  'admin_api_key',
  'password',
  'application_password',
  'client_secret',
  'access_token',
  'refresh_token',
] as const;

// Part of the stored format: changing one makes every value sealed with it unreadable. Connections
// bind to their FIELD, not row id, because their writers upsert on (provider, workspace_id) and
// cannot know the id first; secrets rows bind to the row id, which every writer knows up front.
const oauthAad = (field: string) => `connections.oauth_data.${field}`;
const configAad = (field: string) => `connections.config.${field}`;
const secretAad = (secretId: string) => `secrets.secret_value:${secretId}`;

type Json = Record<string, unknown>;

function mapFields<T>(obj: T, fields: readonly string[], fn: (value: string, field: string) => string): T {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  let out: Json | null = null;
  for (const f of fields) {
    const v = (obj as Json)[f];
    if (typeof v !== 'string' || v === '') continue;
    const next = fn(v, f);
    if (next !== v) {
      out ??= { ...(obj as Json) };
      out[f] = next;
    }
  }
  return (out ?? obj) as T;
}

/** oauth_data with its tokens decrypted. Plaintext (pre-backfill) rows come back unchanged. */
export function openOAuthData<T>(oauth: T): T {
  return mapFields(oauth, OAUTH_SECRET_FIELDS, (v, f) => openSecret(v, oauthAad(f)) as string);
}

/** oauth_data ready to store: token fields sealed, everything else untouched. */
export function sealOAuthData<T>(oauth: T): T {
  return mapFields(oauth, OAUTH_SECRET_FIELDS, (v, f) => seal(v, oauthAad(f)));
}

export function openConfig<T>(config: T): T {
  return mapFields(config, CONFIG_SECRET_FIELDS, (v, f) => openSecret(v, configAad(f)) as string);
}

export function sealConfig<T>(config: T): T {
  return mapFields(config, CONFIG_SECRET_FIELDS, (v, f) => seal(v, configAad(f)));
}

/** A connection row as loaded, with oauth_data and config decrypted. Missing columns stay missing. */
export function openConnection<T extends { oauth_data?: unknown; config?: unknown } | null | undefined>(row: T): T {
  if (!row) return row;
  const next = { ...row } as { oauth_data?: unknown; config?: unknown };
  if ('oauth_data' in row) next.oauth_data = openOAuthData(row.oauth_data);
  if ('config' in row) next.config = openConfig(row.config);
  return next as T;
}

/** secrets.secret_value, decrypted if it is an envelope. */
export function openSecretValue(secretId: string, value: string | null | undefined): string | null {
  if (value == null) return null;
  return openSecret(value, secretAad(secretId)) as string;
}

/**
 * sha256(plaintext) hex, what secrets.secret_hash holds. Once the value is ciphertext the database
 * cannot compute it, so every writer of an encrypted value sets it (migration 20260930000300).
 */
export const secretHash = (plaintext: string) => createHash('sha256').update(plaintext).digest('hex');

/**
 * Everything a secrets insert or update needs for one value: the row id the ciphertext is bound to,
 * the sealed value, and the plaintext-derived columns the database cannot compute from ciphertext.
 */
export function sealSecretRow(plaintext: string, secretId: string = randomUUID()) {
  return {
    id: secretId,
    secret_value: seal(plaintext, secretAad(secretId)),
    secret_hash: secretHash(plaintext),
    issued_key: plaintext.startsWith('orchly_'),
  };
}
