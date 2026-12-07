// Pure helpers for create-orchly: the release it installs, the secrets an install generates and the
// docker/.env it writes.

import { randomBytes } from 'node:crypto';

const hex = (bytes) => randomBytes(bytes).toString('hex');

/**
 * The values a Docker install needs that nobody has to choose, only keep. INNGEST_SIGNING_KEY must be
 * hex (the Inngest server parses it); the rest only need to be long and random.
 */
export function generateSecrets() {
  return {
    CLICKHOUSE_PASSWORD: hex(24),
    UPSTASH_REDIS_REST_TOKEN: hex(32),
    INNGEST_EVENT_KEY: hex(16),
    INNGEST_SIGNING_KEY: hex(32),
    VISITOR_HASH_SECRET: hex(32),
    SECRETS_ENCRYPTION_KEY: hex(32),
    OAUTH_STATE_SECRET: hex(32),
  };
}

const RELEASE = /^v(\d+)\.(\d+)\.(\d+)$/;

/**
 * The newest stable release tag in `git ls-remote --tags --refs` output, or null when there is none.
 * Pre-releases (v1.2.0-rc.1) are skipped: they have no `latest` image and are not for new installs.
 */
export function latestRelease(lsRemote) {
  const newer = (a, b) => {
    const i = a.findIndex((n, j) => n !== b[j]);
    return i >= 0 && a[i] > b[i];
  };
  let best = null;
  for (const line of lsRemote.split('\n')) {
    const tag = line.split('refs/tags/')[1]?.trim();
    const m = tag ? RELEASE.exec(tag) : null;
    if (!m) continue;
    const parts = m.slice(1).map(Number);
    if (!best || newer(parts, best.parts)) best = { tag, parts };
  }
  return best?.tag ?? null;
}

/** The image version of a release tag (v1.2.3 is 1.2.3), or null for a branch or any other ref. */
export function releaseVersion(ref) {
  return ref && RELEASE.test(ref) ? ref.slice(1) : null;
}

const LINE = /^([A-Z][A-Z0-9_]*)=(.*)$/;

/**
 * docker/.env.example with the given values filled in; every other line is kept as it is. Keys the
 * template lacks are refused: they would be a typo, and compose would pass them to the app unread.
 * So is a comment on an assignment line: compose reads `KEY=   # note` as the value "# note".
 */
export function fillEnvFile(template, values) {
  const pending = new Set(Object.keys(values));
  const lines = template.split('\n').map((line) => {
    const m = LINE.exec(line);
    if (!m) return line;
    const [, key, rest] = m;
    if (rest.includes('#')) throw new Error(`${key}: put its comment on the line above`);
    if (!(key in values)) return line;
    const value = String(values[key]);
    if (/\s|#/.test(value)) throw new Error(`${key} cannot contain spaces or #`);
    pending.delete(key);
    return `${key}=${value}`;
  });
  if (pending.size) throw new Error(`Not in the template: ${[...pending].join(', ')}`);
  return lines.join('\n');
}

/** A URL a browser and the app container can both reach: http(s), and not this machine's loopback. */
export function checkSupabaseUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return 'is not a URL';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'must start with https:// or http://';
  if (['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(url.hostname)) {
    return 'cannot be localhost: the Orchly container would reach itself, not Supabase. Use a domain or the host\'s network address';
  }
  return null;
}

/** The app's public URL: http(s) with no path, since links are built from it. */
export function checkAppUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return 'is not a URL';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'must start with https:// or http://';
  if (url.pathname !== '/' || url.search || url.hash) return 'must be just the address, with no path';
  return null;
}

/** A Postgres connection string, for applying the migrations. */
export function checkDatabaseUrl(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'postgresql:' || url.protocol === 'postgres:' ? null : 'must start with postgresql://';
  } catch {
    return 'is not a connection string';
  }
}
