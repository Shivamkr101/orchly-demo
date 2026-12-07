/**
 * Server-side fetch for URLs that come from tenants or content (a site URL, a sitemap entry, a pasted
 * image). Any of those can be aimed at our own infrastructure (cloud metadata, a private database,
 * localhost), so this is the one door those requests go through, on every runtime. Returns a normal
 * Response.
 */
import { dns, type Resolved } from '@/lib/net/dns';
import { onWorkers } from '@/lib/runtime';
import { assertSafeUrlShape, SafeFetchError, vetHost } from './addresses';
import type { Transport, Vet } from './transport';

export { assertSafeUrlShape, expandIPv6, isBlockedAddress, SafeFetchError } from './addresses';

export interface SafeFetchOptions {
  /** Total time for every hop plus reading the body. Default 20s. */
  timeoutMs?: number;
  /** Largest body we will read. Default 10 MB. Exceeding it errors the body stream. */
  maxBytes?: number;
  /** Hops followed when init.redirect is 'follow' (the default). Default 5. */
  maxRedirects?: number;
  /**
   * Allow private addresses. Only for local development against Docker (WordPress) and tests;
   * never set this from anything a tenant controls.
   */
  allowPrivate?: boolean;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;

// Runtime

let transport: Promise<Transport> | null = null;

/** Loaded on first use, so a Worker never evaluates the Node transport's node:dns and undici. */
function currentTransport(): Promise<Transport> {
  transport ??= onWorkers()
    ? import('./workers').then((m) => m.workersTransport())
    : import('./node').then((m) => m.nodeTransport());
  return transport;
}

type Resolver = (host: string) => Promise<Resolved[]>;
let resolverOverride: Resolver | null = null;

/** Tests only: substitute DNS so rebinding and pinning can be exercised without the network. */
export function __setResolverForTests(r: Resolver | null): void {
  resolverOverride = r;
}

/** Resolves a host and refuses it if ANY answer is blocked (an attacker controls the whole set). */
export async function resolvePublic(host: string, allowPrivate = false): Promise<Resolved[]> {
  const resolve = resolverOverride ?? (await dns()).resolve;
  return vetHost(host, resolve, allowPrivate);
}

// One function per policy, so a transport can key a connection pool on it.
const vetPublic: Vet = (host) => resolvePublic(host, false);
const vetAny: Vet = (host) => resolvePublic(host, true);

// Body

/**
 * Turns the caller's body into bytes or a string, so a 307/308 redirect can send it again. FormData
 * and Blob go through a Response, which also yields the right multipart content type.
 */
async function replayableBody(init: RequestInit, headers: Headers): Promise<string | Uint8Array | URLSearchParams | null | undefined> {
  const b = init.body;
  if (b == null || typeof b === 'string' || b instanceof URLSearchParams) return b;
  if (b instanceof ArrayBuffer) return new Uint8Array(b);
  if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  const carrier = new Response(b);
  const type = carrier.headers.get('content-type');
  if (type && !headers.has('content-type')) headers.set('content-type', type);
  return new Uint8Array(await carrier.arrayBuffer());
}

function capBody(body: ReadableStream<Uint8Array>, maxBytes: number, declared: number | null): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let seen = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (declared !== null && declared > maxBytes) {
        await reader.cancel().catch(() => {});
        controller.error(new SafeFetchError('too_large', `Response is larger than ${maxBytes} bytes.`));
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        seen += value.byteLength;
        if (seen > maxBytes) {
          await reader.cancel().catch(() => {});
          controller.error(new SafeFetchError('too_large', `Response is larger than ${maxBytes} bytes.`));
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

// safeFetch

const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization'];

/**
 * Guarantees:
 *   - http(s) only, no credentials in the URL.
 *   - The host must resolve only to public addresses (addresses.ts has the ranges and names).
 *   - The connection goes only to an address that passed: on Node the check runs inside the socket's
 *     own DNS lookup (node.ts); on Workers, Cloudflare's network enforces it (workers.ts).
 *   - Redirects are followed by hand, at most 5, and every hop is checked again.
 *   - A total timeout and a body size cap, enforced while streaming rather than after buffering.
 */
export async function safeFetch(input: string | URL, init: RequestInit = {}, opts: SafeFetchOptions = {}): Promise<Response> {
  const allowPrivate = opts.allowPrivate === true;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const mode = init.redirect ?? 'follow';

  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;

  const send = (await currentTransport()).send;
  const vet = allowPrivate ? vetAny : vetPublic;
  const headers = new Headers(init.headers);
  let method = (init.method ?? 'GET').toUpperCase();
  let body = await replayableBody(init, headers);
  let current = assertSafeUrlShape(input, allowPrivate);

  for (let hop = 0; ; hop++) {
    const res = await send({ url: current, method, headers, body, signal }, vet);

    const location = res.headers.get('location');
    if (REDIRECT_STATUS.has(res.status) && location && mode !== 'manual') {
      await res.body?.cancel().catch(() => {});
      if (mode === 'error') throw new TypeError(`Redirect to ${location} refused.`);
      if (hop >= maxRedirects) throw new SafeFetchError('too_many_redirects', `More than ${maxRedirects} redirects.`);
      const next = assertSafeUrlShape(new URL(location, current), allowPrivate);
      if (next.origin !== current.origin) for (const h of CREDENTIAL_HEADERS) headers.delete(h);
      // Same rewrite browsers do: 303 always, and 301/302 for POST, become a bodiless GET.
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        if (method !== 'HEAD') method = 'GET';
        body = undefined;
        headers.delete('content-type');
        headers.delete('content-length');
      }
      current = next;
      continue;
    }

    const outHeaders = new Headers();
    res.headers.forEach((v, k) => outHeaders.append(k, v));
    const declared = Number(res.headers.get('content-length'));
    const outBody =
      NULL_BODY_STATUS.has(res.status) || method === 'HEAD' || !res.body
        ? null
        : capBody(res.body, maxBytes, Number.isFinite(declared) && declared > 0 ? declared : null);
    const out = new Response(outBody, { status: res.status, statusText: res.statusText, headers: outHeaders });
    Object.defineProperty(out, 'url', { value: current.toString() });
    Object.defineProperty(out, 'redirected', { value: hop > 0 });
    return out;
  }
}

/**
 * The pre-flight check on its own, for callers that hand the URL to something else (a headless
 * browser). Prefer safeFetch: this checks the address but cannot pin it for a later connection.
 */
export async function assertPublicUrl(url: string | URL, allowPrivate = false): Promise<URL> {
  const u = assertSafeUrlShape(url, allowPrivate);
  if (!allowPrivate) await resolvePublic(u.hostname, false);
  return u;
}
