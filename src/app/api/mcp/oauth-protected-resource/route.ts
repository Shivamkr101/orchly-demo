// OAuth 2.0 Protected Resource Metadata (RFC 9728) for the MCP server.
// Served at /.well-known/oauth-protected-resource (via a next.config rewrite). Points MCP clients
// (Claude.ai, ChatGPT) at Supabase's OAuth 2.1 server as the authorization server, so they can run
// discovery → dynamic client registration → authorize → token, then call /api/mcp with the token.
import { publicEnv } from '@/lib/public-env';
import { NextRequest, NextResponse } from 'next/server';
import { generateProtectedResourceMetadata } from 'mcp-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function publicHost(req: NextRequest): string {
  return req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host;
}

/** The externally-reachable MCP endpoint: `/mcp` on the dedicated API subdomain, else `/api/mcp`. */
function publicMcpUrl(req: NextRequest): string {
  const proto = req.headers.get('x-forwarded-proto') ?? 'https';
  const host = publicHost(req);
  const apiHost = publicEnv().apiHost;
  const path = host === apiHost || host.startsWith('api.') ? '/mcp' : '/api/mcp';
  return `${proto}://${host}${path}`;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export function GET(req: NextRequest) {
  const supabaseUrl = publicEnv().supabaseUrl;
  const authServer = `${supabaseUrl}/auth/v1`; // Supabase OAuth 2.1 server
  const resourceUrl = publicMcpUrl(req);

  const metadata = generateProtectedResourceMetadata({
    authServerUrls: [authServer],
    resourceUrl,
  });

  return NextResponse.json(metadata, { headers: CORS });
}
