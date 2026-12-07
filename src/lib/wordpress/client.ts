/**
 * HTTP to the Orchly plugin. Every WordPress call in Orchly goes through `wpRequest`.
 *
 * Errors come back as a `WordPressError` whose message is written for the person reading it in a
 * task, a publish drawer or an approval panel: what went wrong on which site, and what to do.
 */
import type { WordPressConnection } from './connection';
import { bareHost } from '@/lib/url';
import { assertPublicUrl, privateHostsAllowed } from './network';
import { safeFetch } from '@/lib/security/safe-fetch';
import { signedHeaders } from './signature';
import { errorMessage } from '@/lib/errors';

/** The plugin's REST namespace. Signatures cover the route inside it, whatever the site's REST prefix. */
const PLUGIN_NAMESPACE = 'orchly/v2';

/** `/orchly/v2/content/12` for `content/12`: the route the plugin verifies a signature against. */
export function pluginRoute(path: string): string {
  return `/${PLUGIN_NAMESPACE}/${path.replace(/^\/+/, '')}`;
}

export class WordPressError extends Error {
  /** `orchly_*` codes come from the plugin; the rest are Orchly's. */
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = 'WordPressError';
    this.code = code;
    this.status = status;
  }
}

/**
 * The URL for a plugin path. Handles both REST URL forms WordPress reports: `/wp-json/orchly/v2/`
 * with pretty permalinks, and `/?rest_route=/orchly/v2/` without them.
 */
export function pluginEndpoint(restUrl: string, path: string, query?: Record<string, string | number | undefined>): string {
  const cleanPath = path.replace(/^\/+/, '');
  const base = new URL(restUrl);
  let url: URL;
  if (base.searchParams.has('rest_route')) {
    const route = base.searchParams.get('rest_route') ?? '/';
    url = new URL(base.toString());
    url.searchParams.set('rest_route', `${route.replace(/\/+$/, '')}/${cleanPath}`);
  } else {
    url = new URL(cleanPath, base.toString().endsWith('/') ? base.toString() : `${base.toString()}/`);
  }
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }
  return url.toString();
}

export interface WpRequestOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  timeoutMs?: number;
}

export async function wpRequest<T>(
  conn: WordPressConnection,
  method: 'GET' | 'POST',
  path: string,
  opts: WpRequestOptions = {},
): Promise<T> {
  if (!conn.ready || !conn.config.restUrl) {
    throw new WordPressError('not_ready', conn.problem ?? 'WordPress is not connected.');
  }
  const site = bareHost(conn.config.siteUrl) || 'your WordPress site';
  const url = pluginEndpoint(conn.config.restUrl, path, opts.query);

  try {
    await assertPublicUrl(url);
  } catch (e) {
    throw new WordPressError('blocked_host', `Orchly will not call ${site}: ${errorMessage(e, 'address not allowed')}`);
  }

  const body = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;

  let res: Response;
  try {
    // safeFetch vets the address it actually connects to, so DNS cannot change between check and call.
    res = await safeFetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Orchly (+https://orchly.ai)',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        // Signed, never the key itself: see signature.ts.
        ...signedHeaders(conn.key, { method, path: pluginRoute(path), query: opts.query, body }),
      },
      body,
      // A followed 301 turns a POST into a GET and silently drops the body, so redirects are errors.
      redirect: 'manual',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      cache: 'no-store',
    }, { timeoutMs: (opts.timeoutMs ?? 30_000) + 1_000, maxBytes: 50 * 1024 * 1024, allowPrivate: privateHostsAllowed() });
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    throw new WordPressError(
      timedOut ? 'timeout' : 'unreachable',
      timedOut
        ? `${site} did not respond in time. Try again, and if it keeps happening check the site is up.`
        : `Could not reach ${site}. Check the site is up and not blocking requests to /wp-json/.`,
    );
  }

  if (res.status >= 300 && res.status < 400) {
    throw new WordPressError(
      'redirected',
      `${site} redirected Orchly to ${res.headers.get('location') ?? 'another address'}. Open Orchly in WordPress and click Check again so Orchly learns the site's current address.`,
      res.status,
    );
  }

  const text = await res.text();
  let json: (Record<string, unknown> & { code?: unknown; message?: unknown }) | null = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const code = typeof json?.code === 'string' ? json.code : `http_${res.status}`;
    const message = typeof json?.message === 'string' ? json.message : '';
    if (code === 'rest_no_route') {
      throw new WordPressError(code, `The Orchly plugin on ${site} does not support this yet. Update the plugin.`, res.status);
    }
    if (code === 'orchly_unauthorized' || code === 'orchly_not_connected' || code === 'orchly_key_unreadable') {
      throw new WordPressError(code, `${message} Generate a new key in Settings, Integrations, WordPress and paste it into the plugin.`, res.status);
    }
    if (code === 'orchly_unsigned') {
      throw new WordPressError(code, `${site} received the request without its signature headers. A proxy or security plugin in front of WordPress is removing X-Orchly headers.`, res.status);
    }
    if (code === 'orchly_signature_expired') {
      throw new WordPressError(code, `${site} rejected the request as too old. The clock on the WordPress server is probably wrong.`, res.status);
    }
    if (!json) {
      throw new WordPressError(
        code,
        res.status === 403
          ? `${site} blocked the request (HTTP 403). A security plugin or firewall is probably blocking /wp-json/.`
          : `${site} returned HTTP ${res.status}.`,
        res.status,
      );
    }
    throw new WordPressError(code, message || `${site} returned HTTP ${res.status}.`, res.status);
  }

  if (json === null) {
    throw new WordPressError('invalid_response', `${site} returned a response Orchly could not read.`, res.status);
  }
  return json as T;
}
