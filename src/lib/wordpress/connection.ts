/**
 * The one way Orchly finds a workspace's WordPress site and the key to talk to it.
 *
 * WordPress connects through the Orchly plugin and nothing else. A workspace has at most one
 * WordPress connection (`connections_provider_workspace_unique`), so there is never a choice to make
 * about which one to use, and every caller gets the same answer.
 */
import { randomBytes } from 'crypto';
import { claimOnce } from '@/lib/cache/redis-cache';
import { HEADER_KEY_ID, keyId, SIGNATURE_MAX_SKEW_SECONDS, verifySignature } from './signature';
import type { Capability, WordPressConnectionConfig } from './types';
import { openSecretValue } from '@/lib/crypto/connection-secrets';
import { bareHost, sameHost } from '@/lib/url';
import type { Db } from '@/lib/supabase/db';

export { keyId as pluginKeyId } from './signature';

/** The plugin API this code speaks. Plugins reporting less are asked to update. */
export const REQUIRED_PLUGIN_API_VERSION = 2;

const KEY_PATTERN = /^orchly_wp_[A-Za-z0-9_-]{20,128}$/;

export interface WordPressConnection {
  id: string;
  workspaceId: string;
  key: string;
  config: WordPressConnectionConfig;
  /** The site's home URL as the plugin reported it. */
  siteUrl: string | null;
  /** True when Orchly can call the plugin right now. */
  ready: boolean;
  /** Why it is not ready, phrased for the person who has to fix it. */
  problem: string | null;
}

export function generatePluginKey(): string {
  return `orchly_wp_${randomBytes(32).toString('base64url')}`;
}

export function isPluginKeyFormat(key: string | null | undefined): key is string {
  return !!key && KEY_PATTERN.test(key);
}

/** `example.com/blog` for `https://www.Example.com/blog/`. Mirrors Orchly_Settings::normalize_site. */
export function normalizeSite(url: string | null | undefined): string {
  if (!url) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const port = u.port ? `:${u.port}` : '';
    return host + port + u.pathname.replace(/\/+$/, '').toLowerCase();
  } catch {
    return '';
  }
}

/** Whether a page URL is on the connected site. */
export function isOnSite(conn: Pick<WordPressConnection, 'siteUrl'>, pageUrl: string): boolean {
  return sameHost(conn.siteUrl, pageUrl);
}

export function hasCapability(conn: Pick<WordPressConnection, 'config'>, capability: Capability): boolean {
  return !!conn.config.capabilities?.includes(capability);
}

function assess(config: WordPressConnectionConfig, hasKey: boolean): { ready: boolean; problem: string | null } {
  const site = bareHost(config.siteUrl);
  if (!hasKey || config.status === 'disconnected') {
    return { ready: false, problem: 'WordPress is not connected. Generate a key in Settings, Integrations, WordPress.' };
  }
  if (config.status !== 'connected' || !config.restUrl) {
    return {
      ready: false,
      problem: 'The Orchly plugin has not connected yet. Install it on your WordPress site and paste the key under Orchly in the WordPress menu.',
    };
  }
  if ((config.apiVersion ?? 0) < REQUIRED_PLUGIN_API_VERSION) {
    return {
      ready: false,
      problem: `The Orchly plugin on ${site ?? 'your site'} is out of date. Update it from the WordPress Plugins screen, or download the latest version in Settings, Integrations, WordPress.`,
    };
  }
  return { ready: true, problem: null };
}

/**
 * The workspace's WordPress connection with its key, or null when WordPress was never set up.
 *
 * Pass the admin client: `secrets` is not readable through RLS from a request, and every caller has
 * already authorised the workspace.
 */
export async function getWordPressConnection(
  db: Db,
  workspaceId: string,
): Promise<WordPressConnection | null> {
  const { data: row } = await db
    .from('connections')
    .select('id, workspace_id, config, secret_id, is_active, provider_category')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'wordpress')
    .maybeSingle();

  const r = row as {
    id: string; workspace_id: string; config: WordPressConnectionConfig | null; secret_id: string | null;
    is_active: boolean; provider_category: string | null;
  } | null;
  if (!r || !r.is_active || r.provider_category !== 'plugin') return null;

  let key = '';
  if (r.secret_id) {
    const { data: secret } = await db.from('secrets').select('secret_value').eq('id', r.secret_id).maybeSingle();
    key = openSecretValue(r.secret_id, (secret as { secret_value?: string } | null)?.secret_value) ?? '';
  }

  const config = r.config ?? {};
  const { ready, problem } = assess(config, isPluginKeyFormat(key));
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    key,
    config,
    siteUrl: config.status === 'connected' ? config.siteUrl ?? null : null,
    ready,
    problem,
  };
}

interface AuthenticatedPlugin {
  connectionId: string;
  workspaceId: string;
  /** The secret the key matched. A write conditioned on it cannot land after the key is rotated. */
  secretId: string;
  config: WordPressConnectionConfig;
}

export type PluginAuthFailure = 'missing' | 'unknown_key' | 'expired' | 'invalid' | 'replayed';

export type PluginAuthResult =
  | { ok: true; plugin: AuthenticatedPlugin; key: string }
  | { ok: false; reason: PluginAuthFailure };

/** What the plugin records when Orchly refuses its request, phrased for the site owner. */
export function pluginAuthError(reason: PluginAuthFailure): string {
  switch (reason) {
    case 'missing': return 'This request was not signed. Update the Orchly plugin.';
    case 'unknown_key': return 'Orchly did not recognise this key. Generate a new one in Orchly under Settings, Integrations, WordPress.';
    case 'expired': return "The request's timestamp is more than five minutes off. Check the clock on the WordPress server.";
    case 'invalid': return 'The request signature did not match the key. Paste the current key from Orchly into the plugin.';
    case 'replayed': return 'This request was already received once.';
  }
}

/**
 * The connection a signed request from the plugin belongs to.
 *
 * The request names its key by id (a hash prefix, never the key), Orchly loads that connection's key,
 * and the signature proves the sender holds it. The nonce is claimed so a captured request cannot be
 * sent again. The workspace always comes from the matched connection, never from the request.
 */
export async function authenticatePluginRequest(
  db: Db,
  request: { headers: Headers; method: string; nextUrl: { pathname: string; searchParams: URLSearchParams } },
  rawBody: string,
): Promise<PluginAuthResult> {
  const id = request.headers.get(HEADER_KEY_ID);
  if (!id || !/^[a-f0-9]{16}$/.test(id)) return { ok: false, reason: 'missing' };

  const { data: rows } = await db
    .from('connections')
    .select('id, workspace_id, config, secret_id')
    .eq('provider', 'wordpress')
    .eq('provider_category', 'plugin')
    .eq('is_active', true)
    .eq('config->>keyId', id)
    .limit(2);
  const matches = (rows ?? []) as { id: string; workspace_id: string; config: WordPressConnectionConfig | null; secret_id: string | null }[];
  if (matches.length !== 1 || !matches[0].secret_id) return { ok: false, reason: 'unknown_key' };
  const conn = matches[0];
  const secretId = conn.secret_id as string;

  const { data: secret } = await db.from('secrets').select('secret_value').eq('id', secretId).maybeSingle();
  const key = openSecretValue(secretId, (secret as { secret_value?: string } | null)?.secret_value) ?? undefined;
  if (!isPluginKeyFormat(key) || keyId(key) !== id) return { ok: false, reason: 'unknown_key' };

  const verified = verifySignature(key, request.headers, {
    method: request.method,
    path: request.nextUrl.pathname,
    query: request.nextUrl.searchParams,
    body: rawBody,
  });
  if (!verified.ok) return { ok: false, reason: verified.reason };
  if (!(await claimOnce(`wp-nonce:${id}:${verified.nonce}`, SIGNATURE_MAX_SKEW_SECONDS * 2, { failClosed: true }))) {
    return { ok: false, reason: 'replayed' };
  }

  return {
    ok: true,
    key,
    plugin: { connectionId: conn.id, workspaceId: conn.workspace_id, secretId, config: conn.config ?? {} },
  };
}
