/**
 * The two request-time rules that depend on configuration, so one build serves any install: the
 * public API host's routes (api.orchly.ai/v1, /mcp) and the page CSP naming this install's hosts.
 * It authenticates nothing; every route still checks the caller itself (docs/platform/security.md).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { publicEnv } from '@/lib/public-env';
import { reportOnlyCsp } from '@/lib/security/csp';

/**
 * On the API host, the public paths map onto the internal /api routes, so the public surface is
 * api.orchly.ai/v1/... and api.orchly.ai/mcp while the app keeps app.orchly.ai/api/.... The bare
 * root is GET /me in the v1 router (a credential check). Null for every other request.
 */
export function apiHostPath(host: string, pathname: string, apiHost: string): string | null {
  if (host !== apiHost) return null;
  if (pathname === '/') return '/api/v1';
  if (pathname === '/v1' || pathname.startsWith('/v1/')) return `/api${pathname}`;
  if (pathname === '/mcp' || pathname.startsWith('/mcp/')) return `/api${pathname}`;
  return null;
}

export function proxy(request: NextRequest) {
  const env = publicEnv();
  // The Host header, as next.config's `has: host` rules match: nextUrl's host can be the address
  // the server listens on (the standalone server), not the one the client asked for.
  const host = (request.headers.get('host') ?? '').replace(/:\d+$/, '').toLowerCase();
  const apiPath = apiHostPath(host, request.nextUrl.pathname, env.apiHost);
  if (apiPath) {
    const target = request.nextUrl.clone();
    target.pathname = apiPath;
    return NextResponse.rewrite(target);
  }
  const response = NextResponse.next();
  response.headers.set('Content-Security-Policy-Report-Only', reportOnlyCsp(env));
  return response;
}

export const config = {
  matcher: [
    // The API host's public paths. Dots are allowed here: v1 paths can carry a domain.
    '/v1/:path*',
    '/mcp/:path*',
    // Pages: everything without a file extension outside /api and /_next. Client navigations (RSC
    // fetches) and prefetches skip it, since a CSP only applies to a document.
    {
      source: '/((?!api/|_next/|.*\\.[\\w]+$).*)',
      missing: [
        { type: 'header', key: 'rsc' },
        { type: 'header', key: 'next-router-prefetch' },
      ],
    },
  ],
};
