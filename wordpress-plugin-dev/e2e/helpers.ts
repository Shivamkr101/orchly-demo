/**
 * Shared helpers for the plugin's end-to-end tests: WP-CLI, the plugin's REST API, the mock Orchly
 * server, page fetching and head-tag parsing.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { signedHeaders } from '../../src/lib/wordpress/signature';

const PORT = Number(process.env.ORCHLY_WP_PORT ?? 8090);
export const MOCK_PORT = Number(process.env.ORCHLY_MOCK_PORT ?? 4545);
export const SITE = `http://localhost:${PORT}`;
const MOCK = `http://localhost:${MOCK_PORT}`;
/** The mock as WordPress (inside Docker) reaches it. */
export const MOCK_FROM_WP = `http://host.docker.internal:${MOCK_PORT}`;
export const KEY = 'orchly_wp_E2eTestKey0123456789abcdefghijklmnopqrstu';
export const SEO_PLUGINS = ['wordpress-seo', 'seo-by-rank-math', 'all-in-one-seo-pack', 'wp-seopress', 'autodescription'] as const;
/** SEO plugins that print head tags and have no adapter: [slug, name the plugin reports]. */
export const UNSUPPORTED_SEO_PLUGINS = [
  ['squirrly-seo', 'Squirrly SEO'],
  ['smartcrawl-seo', 'SmartCrawl'],
  ['slim-seo', 'Slim SEO'],
  ['surerank', 'SureRank'],
  ['seo-simple-pack', 'SEO Simple Pack'],
] as const;
const PERMISSIONS = ['create_content', 'publish_content', 'edit_content', 'seo', 'redirects', 'robots_txt'] as const;

const DOCKER = path.resolve(import.meta.dirname, '../docker.sh');

/** WP-CLI inside the test stack. */
export function wp(...args: string[]): string {
  return execFileSync('bash', [DOCKER, 'wp', ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 20 * 1024 * 1024 }).trim();
}

/** Run PHP inside WordPress. Output is whatever the code echoes. */
export function php(code: string): string {
  return wp('eval', code);
}

export async function mockReset(config: Record<string, unknown> = {}): Promise<void> {
  await fetch(`${MOCK}/__reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config }) });
}

export async function mockConfig(config: Record<string, unknown>): Promise<void> {
  await fetch(`${MOCK}/__config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config }) });
}

export async function mockRequests(pathPrefix?: string): Promise<any[]> {
  const all = (await (await fetch(`${MOCK}/__requests`)).json()) as any[];
  return pathPrefix ? all.filter((r) => r.path.startsWith(pathPrefix)) : all;
}

/**
 * Wait for the plugin to send something to the mock, running its outbox flush if it queued one. Only
 * Orchly's own event runs: a due event another plugin left behind could fail or stall the whole run.
 * The event is named rather than picked with --due-now: WP-CLI skips a --due-now run while WordPress's
 * `doing_cron` lock is set, and a page visit sets it whenever WordPress tries to spawn cron.
 */
export async function waitForMock(pathPrefix: string, predicate: (r: any) => boolean = () => true, timeoutMs = 20_000): Promise<any[]> {
  const started = Date.now();
  let ranCron = false;
  while (Date.now() - started < timeoutMs) {
    const found = (await mockRequests(pathPrefix)).filter(predicate);
    if (found.length) return found;
    if (!ranCron && Date.now() - started > 3_000) {
      ranCron = true;
      try {
        wp('cron', 'event', 'run', 'orchly_flush_events');
      } catch {
        // Nothing scheduled is not an error for this purpose.
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return [];
}

/** Save the key as the admin and handshake with the mock, the way the Connect button does. */
export async function connect(): Promise<void> {
  await mockReset({ key: KEY });
  const out = php(
    `wp_set_current_user(1);
     Orchly\\Settings::disconnect();
     Orchly\\Settings::set_key('${KEY}');
     Orchly\\Settings::update_connection(array('user_id' => 1));
     echo Orchly\\Api\\Client::handshake() ? 'CONNECTED' : 'FAILED ' . wp_json_encode(Orchly\\Settings::connection());`,
  );
  if (!out.endsWith('CONNECTED')) throw new Error(`Handshake with the mock failed: ${out}`);
}

/** Allow everything except the listed permissions. */
export function setPermissions(off: readonly string[] = []): void {
  const map = PERMISSIONS.map((p) => `'${p}' => ${off.includes(p) ? 'false' : 'true'}`).join(', ');
  php(`Orchly\\Settings::update_prefs(array('permissions' => array(${map})));`);
}

/** Headers that sign a request the way Orchly does, for a full plugin REST URL. */
export function authHeaders(key: string | null, method: string, url: string, body?: string, now?: number): Record<string, string> {
  if (!key) return {};
  const u = new URL(url);
  return signedHeaders(key, { method, path: u.pathname.replace(/^\/wp-json/, ''), query: u.searchParams, body }, { now });
}

export async function api<T = any>(
  method: 'GET' | 'POST',
  route: string,
  body?: unknown,
  opts: { key?: string | null; headers?: Record<string, string> } = {},
): Promise<{ status: number; json: T }> {
  const url = `${SITE}/wp-json/orchly/v2/${route.replace(/^\/+/, '')}`;
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(payload ? { 'Content-Type': 'application/json' } : {}),
    ...authHeaders(opts.key === undefined ? KEY : opts.key, method, url, payload),
    ...(opts.headers ?? {}),
  };
  const res = await fetch(url, { method, headers, body: payload, redirect: 'manual' });
  const text = await res.text();
  let json: any = text;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON responses are returned as text.
  }
  return { status: res.status, json };
}

export async function page(pathname: string, headers: Record<string, string> = {}): Promise<{ status: number; html: string; headers: Headers }> {
  const sep = pathname.includes('?') ? '&' : '?';
  const res = await fetch(`${SITE}${pathname}${sep}e2e=${Date.now()}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/127 Safari/537.36', ...headers },
    redirect: 'manual',
  });
  return { status: res.status, html: await res.text(), headers: res.headers };
}

const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');

/** Every SEO-relevant head tag, counted, so a duplicate is visible. */
export function headTags(doc: string) {
  const end = doc.toLowerCase().indexOf('</head>');
  const head = end > 0 ? doc.slice(0, end) : doc;
  const attrs = (tag: string) => {
    const out: Record<string, string> = {};
    for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? '');
    return out;
  };
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const links = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const titleMatches = [...head.matchAll(/<title[^>]*>([\s\S]*?)<\/title>/gi)];
  return {
    titles: titleMatches.map((m) => decode(m[1]).trim()),
    rawTitles: titleMatches.map((m) => m[1]),
    canonicals: links.filter((l) => (l.rel ?? '').toLowerCase().split(/\s+/).includes('canonical')).map((l) => l.href),
    descriptions: metas.filter((m) => (m.name ?? '').toLowerCase() === 'description').map((m) => m.content),
    robots: metas.filter((m) => (m.name ?? '').toLowerCase() === 'robots').map((m) => m.content),
    ogTitles: metas.filter((m) => (m.property ?? '').toLowerCase() === 'og:title').map((m) => m.content),
    orchlySchemas: (doc.match(/class="orchly-schema"/g) ?? []).length,
    queries: Number(doc.match(/orchly-test-queries: (\d+)/)?.[1] ?? Number.NaN),
  };
}

/** Every SEO plugin a test switches on, supported or not. */
const ALL_SEO_PLUGINS: readonly string[] = [...SEO_PLUGINS, ...UNSUPPORTED_SEO_PLUGINS.map(([slug]) => slug)];

/** Slugs of the active plugins, read with no plugin loaded so none can change the answer. */
function activePlugins(): string[] {
  return wp('plugin', 'list', '--status=active', '--field=name', '--skip-plugins', '--skip-themes')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Deactivate plugins and confirm they are off. They are not loaded for the command, so their own
 * deactivation hooks do not run: an SEO plugin's code running under WP-CLI could otherwise end the
 * command with a success code while leaving the plugin active, and every later test would then run
 * with two SEO plugins printing the same tags.
 */
export function deactivatePlugins(slugs: readonly string[]): void {
  const active = activePlugins().filter((slug) => slugs.includes(slug));
  if (!active.length) return;
  wp('plugin', 'deactivate', ...active, `--skip-plugins=${active.join(',')}`);
  const left = activePlugins().filter((slug) => slugs.includes(slug));
  if (left.length) throw new Error(`Still active after deactivation: ${left.join(', ')}`);
}

/** Deactivate every SEO plugin, supported or not, then activate one (or none). */
export function useSeoPlugin(plugin: string | null): void {
  deactivatePlugins(ALL_SEO_PLUGINS);
  if (!plugin) return;
  wp('plugin', 'activate', plugin);
  if (!activePlugins().includes(plugin)) throw new Error(`${plugin} did not activate.`);
}

export function clearDebugLog(): void {
  php(`@file_put_contents(WP_CONTENT_DIR . '/debug.log', '');`);
}

/** PHP notices, warnings and errors raised from the Orchly plugin since the log was cleared. */
export function orchlyNotices(): string[] {
  const log = php(`echo file_exists(WP_CONTENT_DIR . '/debug.log') ? file_get_contents(WP_CONTENT_DIR . '/debug.log') : '';`);
  return log.split('\n').filter((line) => /plugins\/orchly\//.test(line));
}

export const termNames = (post: any, taxonomy: string): string[] => (post.terms?.[taxonomy] ?? []).map((t: any) => t.name);

export const unique = (label: string) => `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** The slice of a puppeteer Browser the tests log in with, so this file needs no puppeteer import. */
interface LoginBrowser {
  newPage(): Promise<{
    goto(url: string, opts: { waitUntil: 'load' }): Promise<unknown>;
    $eval(selector: string, fn: (el: Element, value: string) => void, value: string): Promise<void>;
    click(selector: string): Promise<void>;
    waitForNavigation(opts: { waitUntil: 'load' }): Promise<unknown>;
    url(): string;
    close(): Promise<void>;
  }>;
}

/**
 * Signs the browser in as the test admin. The fields are set rather than typed: typing as soon as the
 * HTML arrives raced wp-login's own focus script and could garble the password, so a later test found
 * itself signed out. The login must land in wp-admin, or this throws.
 */
export async function logInAsAdmin(browser: LoginBrowser): Promise<void> {
  const page = await browser.newPage();
  try {
    await page.goto(`${SITE}/wp-login.php`, { waitUntil: 'load' });
    const fill = (el: Element, value: string) => { (el as HTMLInputElement).value = value; };
    await page.$eval('#user_login', fill, 'admin');
    await page.$eval('#user_pass', fill, 'admin');
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
    if (!new URL(page.url()).pathname.startsWith('/wp-admin')) throw new Error(`Admin login did not reach wp-admin (landed on ${page.url()}).`);
  } finally {
    await page.close();
  }
}
