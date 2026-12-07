const fs = require('node:fs');
const path = require('node:path');

// Paid features plug in through ee/server.ts and ee/client.ts (@edition/*). Without ee/, as in the
// community image, the empty community entry points are used.
const hasEe = fs.existsSync(path.join(__dirname, 'ee', 'server.ts'));
const editionDir = hasEe ? path.join(__dirname, 'ee') : path.join(__dirname, 'src', 'lib', 'edition', 'community');

/**
 * Security headers for every response (SEC-18), on every deploy target. X-Robots-Tag keeps the app
 * out of search engines: it is a product, not content.
 *
 * Framing is denied everywhere, including /share/[token]: shared reports are opened by link, and
 * nothing in the product hands out an embed code. If embedding is ever wanted, give /share/:path*
 * its own entry with `frame-ancestors *` and no X-Frame-Options.
 *
 * These are fixed at build time, so nothing here may depend on configuration. The full CSP names
 * this install's Supabase and PostHog hosts, so src/proxy.ts builds it per request (lib/security/csp.ts).
 */
function securityHeaders() {
  return [
    { key: 'X-Robots-Tag', value: 'noindex, nofollow, nosnippet, noarchive, noimageindex' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
    { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
    // Enforced on its own so framing is blocked today, while the rest of the policy is only reported.
    { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  ];
}

// Both Linux architectures: Vercel builds x64, a Docker image may be built for arm64.
const DUCKDB_LINUX = './node_modules/@duckdb/node-bindings-linux-*/**/*';

/*
 * The Cloudflare Workers build: `npm run cf:build`, or any build in Cloudflare's Workers Builds, which
 * sets WORKERS_CI (the Deploy button runs `npm run build` there; docs/platform/cloudflare.md). Workers
 * load no native addons, so DuckDB is replaced by a module that fails to import (saved results then report
 * themselves unavailable). ws's optional native helpers, which it already tolerates missing, are
 * ignored: left as externals, they fail the OpenNext bundle, which must resolve every require.
 */
const forWorkers = process.env.ORCHLY_BUILD_TARGET === 'cloudflare' || process.env.WORKERS_CI === '1';
const WORKERS_ALIASES = { '@duckdb/node-api': path.join(__dirname, 'src/lib/results/duckdb-unavailable.ts') };
const WORKERS_IGNORED = /^(bufferutil|utf-8-validate)$/;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Saved results need DuckDB and a disk, which a Worker has neither of (src/lib/results/availability.ts).
  env: { ORCHLY_SAVED_RESULTS: forWorkers ? 'off' : 'on' },
  // .next/standalone is the Docker image's server (Dockerfile) and what OpenNext bundles into the
  // Worker: the traced files only, no node_modules install. Vercel packages functions from the same
  // traces and never reads the folder, so it is not written there.
  output: process.env.VERCEL && !forWorkers ? undefined : 'standalone',
  // Paid routes and pages are entry files named route.ee.ts, page.ee.tsx and so on, which re-export
  // from ee/ (@ee/*). Without ee/ Next does not treat them as routes, so those URLs are simply absent.
  pageExtensions: hasEe ? ['ee.tsx', 'ee.ts', 'tsx', 'ts', 'jsx', 'js'] : ['tsx', 'ts', 'jsx', 'js'],
  experimental: {
    // Client router cache: a page visited in the last minute (or prefetched) is shown from memory on
    // back/forward and sidebar clicks instead of waiting on a fresh RSC round trip.
    // 180s is safe for freshness: the only server data on workspace routes is the boot payload
    // (user + workspace list), which the shell seeds into the stores once and never re-reads; every
    // page fetches its own data client-side, so a cached RSC payload never shows stale numbers.
    staleTimes: { dynamic: 180, static: 300 },
  },
  // framer-api holds a stateful WebSocket connection. Bundling it into the serverless output can
  // break that at runtime while working fine locally, which is exactly the shape of the Framer
  // "no collections" failure. Left external, it is required from node_modules as-is.
  // DuckDB (saved results, src/lib/results) is a native addon: required from node_modules as-is.
  serverExternalPackages: ['@supabase/supabase-js', 'framer-api', ...(forWorkers ? [] : ['@duckdb/node-api', '@duckdb/node-bindings'])],
  // Files a route reads at run time that tracing cannot see. Project files a route needs (the
  // WordPress plugin ZIP, Tailwind's stylesheet) are bundled as generated modules instead
  // (scripts/codegen/generate-modules.mjs), because a Cloudflare Worker has no files at all.
  outputFileTracingIncludes: {
    /*
     * duckdb.node loads libduckdb.so (about 70 MB) at run time, which file tracing does not follow.
     * Every route that can save or query a result needs it: the agent (chat, runs on Workflows and
     * Inngest), MCP and the REST API.
     */
    '/api/mcp': [DUCKDB_LINUX],
    '/api/v1/[[...path]]': [DUCKDB_LINUX],
    '/api/agent-platform/**': [DUCKDB_LINUX],
    '/api/inngest': [DUCKDB_LINUX],
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders() }];
  },
  async redirects() {
    // Grids were called Tables until 22 Nov 2026; old links, bookmarks and agent messages still say /tables.
    return [
      { source: '/:workspaceSlug((?!api/)[^/]+)/tables', destination: '/:workspaceSlug/grids', permanent: true },
      { source: '/:workspaceSlug((?!api/)[^/]+)/tables/:path*', destination: '/:workspaceSlug/grids/:path*', permanent: true },
    ];
  },
  async rewrites() {
    // The public API host (api.orchly.ai/v1, /mcp) is routed in src/proxy.ts, which reads the host at
    // run time; a rewrite here would fix it at build time.
    return {
      afterFiles: [
        // Every host, the API host included: serve MCP OAuth discovery metadata from a normal route
        // (App Router doesn't reliably route dot-prefixed folders).
        { source: '/.well-known/oauth-protected-resource', destination: '/api/mcp/oauth-protected-resource' },
        { source: '/.well-known/oauth-protected-resource/:path*', destination: '/api/mcp/oauth-protected-resource' },
      ],
    };
  },
  webpack: (config, { isServer, webpack }) => {
    config.resolve.alias['@edition'] = editionDir;
    config.resolve.alias['@ee'] = path.join(__dirname, 'ee');
    if (isServer && forWorkers) {
      Object.assign(config.resolve.alias, WORKERS_ALIASES);
      config.plugins.push(new webpack.IgnorePlugin({ resourceRegExp: WORKERS_IGNORED }));
    }
    // Handle Node.js built-ins for client-side builds (Inngest compatibility)
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        // Standard Node.js modules
        async_hooks: false,
        fs: false,
        net: false,
        tls: false,
        crypto: false,
        stream: false,
        url: false,
        zlib: false,
        http: false,
        https: false,
        assert: false,
        os: false,
        path: false,
        // Node: protocol modules (Next.js 15 + Inngest)
        'node:async_hooks': false,
        'node:crypto': false,
        'node:fs': false,
        'node:path': false,
        'node:url': false,
        'node:util': false,
        'node:stream': false,
        'node:buffer': false,
      };

      // Mark node: imports as external for client builds
      config.externals = config.externals || [];
      config.externals.push(function(context, request, callback) {
        if (request.startsWith('node:')) {
          return callback(null, 'commonjs ' + request);
        }
        callback();
      });
    }

    return config;
  },
}

// BotID (instrumentation-client.ts) needs its challenge script proxied through our own domain.
module.exports = nextConfig
