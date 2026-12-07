import { NextRequest, NextResponse } from 'next/server';
import { resolveWorkspace } from '@/lib/gsc/dashboard';
import { readOrganicStatus } from '@/lib/organic/status';
import { serverTiming } from '@/lib/perf/server-timing';

export const dynamic = 'force-dynamic';

/**
 * Fast connection status for the Organic pages (see lib/organic/status). Returns 200 with
 * { gsc, ga4, bing } booleans so a page can render the right screen (a Connect empty state vs a data
 * skeleton) without firing, and retrying, the data endpoints that 404 when nothing is connected.
 * The dashboard reads the same status from /api/organic/overview; the Indexing tab reads this.
 */
export async function GET(request: NextRequest) {
  const t = serverTiming();
  const ws = await t.time('ctx', resolveWorkspace(request));
  if ('error' in ws) {
    // Auth/access problems propagate; an unknown workspace reads as "nothing connected".
    if (ws.status === 404) return NextResponse.json({ gsc: false, ga4: false, bing: false });
    return t.json({ error: ws.error }, { status: ws.status });
  }
  return t.json(await t.time('pg', readOrganicStatus(ws.admin, ws.workspaceId)));
}
