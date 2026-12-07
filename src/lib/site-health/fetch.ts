/**
 * Site Health's dual fetch: every URL is fetched as a plain HTTP client that runs no JavaScript and,
 * when the caller samples it, in a real browser. The divergence between the two is the finding.
 * Rendering is the expensive half, so `rendered: null` ("not rendered this crawl") is a first-class
 * outcome that checks treat as not-applicable, never as a pass.
 */
import { exactUrlKey, normaliseUrl } from './extract';
import { assertPublicUrl, safeFetch, SafeFetchError } from '@/lib/security/safe-fetch';
import { bareHost } from '@/lib/url';

/** Identifies us honestly. Spoofing a crawler's user agent is what §15 established cannot work. */
export const USER_AGENT =
  'Mozilla/5.0 (compatible; OrchlyBot/1.0; +https://orchly.ai/bot) Site-Health-Audit';

/**
 * The same identity without the "Mozilla/5.0 (compatible; ...)" wrapper. Some hosts' bot protection
 * drops the connection, with no response at all, for an unknown bot in the wrapped form and serves
 * the plain form normally (SiteGround's does: every page and the sitemap come back as status 0 while
 * browsers, Googlebot and the plain form all get 200).
 */
export const USER_AGENT_PLAIN = 'OrchlyBot/1.0 (+https://orchly.ai/bot) Site-Health-Audit';

/** Hosts that dropped the wrapped form and answered the plain one, so the rest of a crawl skips the failing try. */
const plainAgentHosts = new Set<string>();

/** Which form of our user agent to send to this host. */
export function orchlyUserAgent(url: string): string {
  return plainAgentHosts.has(bareHost(url) ?? '') ? USER_AGENT_PLAIN : USER_AGENT;
}

/**
 * Fetch as Orchly. When the host drops the connection without answering (`dropped`), try once more
 * with the plain form, and remember the host when that one is answered. A timeout is not a drop: a
 * slow site would only be fetched twice as slowly.
 */
export async function withOrchlyAgent<T>(url: string, attempt: (userAgent: string) => Promise<T>, dropped: (result: T) => boolean): Promise<T> {
  const userAgent = orchlyUserAgent(url);
  const first = await attempt(userAgent);
  if (userAgent !== USER_AGENT || !dropped(first)) return first;
  const again = await attempt(USER_AGENT_PLAIN);
  if (dropped(again)) return first;
  plainAgentHosts.add(bareHost(url) ?? '');
  return again;
}

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';

export interface RawFetch {
  url: string;
  finalUrl: string;
  statusCode: number;
  headers: Record<string, string>;
  html: string;
  /** Size of the HTML as delivered to the parser (decoded). The same measure on every host. */
  bytes: number;
  /** From the first request to the full body, including every redirect hop and the download. */
  responseTimeMs: number;
  /**
   * How long the server that answered took to start answering: the final hop's request to its
   * headers. What F-027 measures; redirects and download time are not the server being slow.
   */
  serverMs: number;
  redirectHops: number;
  /**
   * The status of each redirect hop, in order; empty when there was no redirect. R-041 needs the
   * 302 a hop answered with, which the final status (the page the chain landed on) never shows.
   */
  redirectStatuses: number[];
  redirectTarget: string | null;
  redirectLoop: boolean;
  timedOut: boolean;
  error: string | null;
}

export interface RenderedFetch {
  html: string;
  /** Absolute URLs of scripts and stylesheets the page loaded, for N-026 and F-101. */
  subresources: string[];
  error: string | null;
  /** Whose failure it was. See PageSignals.renderFailure. */
  failure: 'page' | 'infrastructure' | null;
}

/**
 * Devtools-protocol failures are ours, not theirs. A closed target or a dropped connection means
 * the browser went away; it says nothing about whether the customer's page renders.
 */
const INFRASTRUCTURE = /protocol error|target closed|connection closed|session closed|browser has disconnected|websocket/i;

const classifyRenderError = (message: string): 'page' | 'infrastructure' =>
  INFRASTRUCTURE.test(message) ? 'infrastructure' : 'page';

/**
 * Follows redirects manually rather than letting fetch do it, because the hop COUNT is the finding
 * for R-042 and R-050 and `redirect: 'follow'` throws it away. Also detects loops, which a hop cap
 * alone would report as "too many hops" and mislead the fix.
 */
export async function fetchRaw(url: string, timeoutMs = 15_000, maxHops = 10, extraHeaders: Record<string, string> = {}): Promise<RawFetch> {
  // A caller that sets its own user agent (fetching as another crawler) gets exactly that.
  if (Object.keys(extraHeaders).some((k) => k.toLowerCase() === 'user-agent')) {
    return fetchRawAs(url, timeoutMs, maxHops, extraHeaders, USER_AGENT);
  }
  return withOrchlyAgent(
    url,
    (userAgent) => fetchRawAs(url, timeoutMs, maxHops, extraHeaders, userAgent),
    (r) => r.statusCode === 0 && !r.timedOut,
  );
}

async function fetchRawAs(url: string, timeoutMs: number, maxHops: number, extraHeaders: Record<string, string>, userAgent: string): Promise<RawFetch> {
  const started = Date.now();
  /*
   * Exact keys, slash kept, and seeded with the start: /a -> /a/ is a hop, not a loop. Keyed on the
   * slash-free form, http://site/blog -> https://site/blog -> https://site/blog/ would be reported
   * as a loop.
   */
  const seen = new Set<string>([exactUrlKey(url)]);
  let current = url;
  let hopStarted = started;
  let hops = 0;
  const statuses: number[] = [];
  let loop = false;

  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      // Crawled URLs come from the customer's sitemap and links: SSRF-safe fetch, one hop at a time
      // (manual), and every hop goes back through it.
      const res = await safeFetch(
        current,
        {
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'user-agent': userAgent, accept: 'text/html,application/xhtml+xml,*/*;q=0.8', ...extraHeaders },
        },
        { timeoutMs: timeoutMs + 1_000, maxBytes: 20 * 1024 * 1024 },
      );
      clearTimeout(timer);

      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));

      const isRedirect = res.status >= 300 && res.status < 400 && headers.location;
      if (isRedirect && hops < maxHops) {
        const next = new URL(headers.location!, current).toString();
        // Tracking parameters dropped (a loop between /a and /a?utm_source=x is still a loop), slash kept.
        const key = exactUrlKey(next);
        if (seen.has(key)) {
          loop = true;
        } else {
          seen.add(key);
          hops += 1;
          statuses.push(res.status);
          current = next;
          hopStarted = Date.now();
          continue;
        }
      }

      const serverMs = Date.now() - hopStarted;
      const html = res.headers.get('content-type')?.includes('text/html') ? await res.text() : '';

      return {
        url,
        finalUrl: current,
        statusCode: res.status,
        headers,
        html,
        // Not Content-Length: behind a compressing CDN that is the compressed size, and on a chunked
        // response it is absent, so the same page measured 107 KB on one host and 712 KB on another.
        bytes: Buffer.byteLength(html),
        responseTimeMs: Date.now() - started,
        serverMs,
        redirectHops: hops,
        redirectStatuses: [...statuses],
        redirectTarget: hops > 0 ? current : null,
        redirectLoop: loop,
        timedOut: false,
        error: null,
      };
    } catch (err) {
      clearTimeout(timer);
      const aborted = err instanceof Error && err.name === 'AbortError';
      return {
        url,
        finalUrl: current,
        // 0, not 500: we did not receive a status. Reporting a fabricated 500 would put a server
        // error on the customer's worklist that their server never returned.
        statusCode: 0,
        headers: {},
        html: '',
        bytes: 0,
        responseTimeMs: Date.now() - started,
        serverMs: Date.now() - hopStarted,
        redirectHops: hops,
        redirectStatuses: [...statuses],
        redirectTarget: hops > 0 ? current : null,
        redirectLoop: loop,
        timedOut: aborted,
        error: aborted ? `timed out after ${timeoutMs}ms` : err instanceof Error ? err.message : String(err),
      };
    }
  }
}

/**
 * A page at its real address. Issues and pinned pages store a page by its identity, which has no
 * trailing slash; on a site that adds one, fetching the identity measures the site's own slash
 * redirect instead of the page. When the only redirect is to the same page's other slash form, the
 * page is fetched again at the address it lives at.
 */
export async function fetchPage(url: string, timeoutMs = 15_000, maxHops = 10, extraHeaders: Record<string, string> = {}): Promise<RawFetch> {
  const first = await fetchRaw(url, timeoutMs, maxHops, extraHeaders);
  if (first.redirectHops > 0 && !first.redirectLoop && first.finalUrl
    && normaliseUrl(first.finalUrl) === normaliseUrl(url) && exactUrlKey(first.finalUrl) !== exactUrlKey(url)) {
    return fetchRaw(first.finalUrl, timeoutMs, maxHops, extraHeaders);
  }
  return first;
}

/**
 * The rendered half. Blocks images, media and fonts — worth roughly 6x on bandwidth and nothing in
 * signal, because we need the DOM, not the pixels.
 *
 * `browser` is injected so the Cloud Run worker can hold one pool across thousands of pages instead
 * of paying browser startup per URL, which is the difference between a crawl and a bad afternoon.
 */
export async function fetchRendered(
  browser: RenderBrowser,
  url: string,
  timeoutMs = 30_000,
): Promise<RenderedFetch> {
  const subresources: string[] = [];
  let page: RenderPage | null = null;

  try {
    page = await browser.newPage();
    await page.setUserAgent(BROWSER_UA);
    await page.setRequestInterception(true);

    page.on('request', async (req) => {
      const type = req.resourceType();
      if (type === 'image' || type === 'media' || type === 'font') return req.abort();
      if (type === 'script' || type === 'stylesheet') subresources.push(req.url());
      // The page decides what the browser requests, so every request is checked before it goes out.
      if (!(await browserMayRequest(req.url()))) return req.abort();
      return req.continue();
    });

    // Refused before the browser starts, so a private address never costs a render.
    await assertPublicUrl(url);
    await page.goto(url, { waitUntil: 'networkidle2', timeout: timeoutMs });
    const html = await page.content();
    return { html, subresources, error: null, failure: null };
  } catch (err) {
    // A render failure is itself a finding (N-027), so it is returned rather than thrown. The
    // distinction from "not sampled for rendering" is what stops a sampling decision reading as a
    // hydration bug.
    const message = err instanceof Error ? err.message : String(err);
    return { html: '', subresources, error: message, failure: classifyRenderError(message) };
  } finally {
    await page?.close().catch(() => {});
  }
}

/**
 * Chrome resolves DNS itself, so it cannot be pinned the way safeFetch pins a socket. What it can do
 * is refuse any request whose host resolves privately at the moment we check, cached per host for
 * the life of the process. data: and blob: URLs never leave the browser. A rebinding answer between
 * our check and Chrome's lookup is the residual risk; the worker's network egress rules are the
 * backstop for that.
 */
const hostVerdicts = new Map<string, Promise<boolean>>();
async function browserMayRequest(raw: string): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const key = u.host;
  let verdict = hostVerdicts.get(key);
  if (!verdict) {
    verdict = assertPublicUrl(`${u.protocol}//${u.host}/`).then(
      () => true,
      (err) => {
        // A refusal is remembered; a DNS hiccup is not, or one blip would block a host all crawl.
        if (!(err instanceof SafeFetchError)) hostVerdicts.delete(key);
        return false;
      },
    );
    hostVerdicts.set(key, verdict);
    if (hostVerdicts.size > 5_000) hostVerdicts.delete(hostVerdicts.keys().next().value!);
  }
  return verdict;
}

/** The slice of puppeteer we use, declared structurally so nothing here imports puppeteer. */
interface RenderPage {
  setUserAgent(ua: string): Promise<void>;
  setRequestInterception(on: boolean): Promise<void>;
  on(event: 'request', handler: (req: InterceptedRequest) => unknown): void;
  goto(url: string, opts: { waitUntil: string; timeout: number }): Promise<unknown>;
  content(): Promise<string>;
  close(): Promise<void>;
}

interface InterceptedRequest {
  resourceType(): string;
  url(): string;
  abort(): unknown;
  continue(): unknown;
}

export interface RenderBrowser {
  newPage(): Promise<RenderPage>;
}
