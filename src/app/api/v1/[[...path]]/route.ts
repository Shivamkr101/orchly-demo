// The public REST API. Every /v1 endpoint is defined once in src/lib/api/endpoints/* and served
// through this one route by the router (src/lib/api/router.ts); see docs/features/public-api-and-mcp.md.
import '@edition/server';
import type { NextRequest } from 'next/server';
import { handleRest } from '@/lib/api/router';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Research and content briefs take up to a couple of minutes; everything else returns in seconds.
export const maxDuration = 300;

type Ctx = { params: Promise<{ path?: string[] }> };

async function handle(req: NextRequest, { params }: Ctx) {
  return handleRest(req, (await params).path);
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE, handle as OPTIONS };
