/**
 * Which JavaScript runtime the server code is in. Docker and Vercel run Node; the Cloudflare
 * deploy runs on Workers, where node:dns, sockets and native modules are missing or partial.
 */

/** Cloudflare's documented way for code to tell it is running in a Worker. */
export function onWorkers(): boolean {
  return globalThis.navigator?.userAgent === 'Cloudflare-Workers';
}

declare global {
  /** Cloudflare bindings this app reads (wrangler.jsonc); OpenNext declares its own. */
  interface CloudflareEnv {
    BROWSER?: { fetch: typeof fetch };
  }
}
