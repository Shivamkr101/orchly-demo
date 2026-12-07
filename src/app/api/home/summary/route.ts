/**
 * The Home dashboard in one request: stat strip, agent status counts and the first page of the
 * review queue (src/lib/home/summary.ts). `range` is part of the analytics cache key. `only=analytics`
 * serves the range picker: the counts and queue do not depend on the window, and re-fetching them
 * costs two Supabase round trips (~600ms from iad1 to us-west-1); with it a switch is one Redis read.
 */
import '@edition/server';
import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import { route } from '@/lib/route';
import { withStaleWhileRevalidate } from '@/lib/cache/redis-cache';
import { loadAiKpis, loadOrganicKpis, loadAiTrafficSummary, toHomeRange, type HomeRange } from '@/lib/home/summary';
import { homeSummarySections } from '@/lib/home/sections';
import type { WorkspaceContext } from '@/lib/workspace-context';
import { log } from '@/lib/log';
import type { Db } from '@/lib/supabase/db';

export const dynamic = 'force-dynamic';

// Served straight from cache for two minutes; after that the stale copy still answers instantly
// and a refresh runs once the response is sent. A day old, it is recomputed inline.
const ANALYTICS_FRESH_SECONDS = 120;
const ANALYTICS_MAX_AGE_SECONDS = 24 * 3600;
// Bump when the cached analytics shape changes.
const CACHE_VERSION = 1;

// Each card fails on its own, as it did when each had its own route.
const settle = <T,>(p: Promise<T>, label: string): Promise<T | null> =>
  p.catch((e) => { void log.error(`${label}`, e?.message ?? e); return null; });

const loadAnalytics = (admin: Db, workspaceId: string, range: HomeRange, ctx: WorkspaceContext) =>
  withStaleWhileRevalidate(
    `home:v${CACHE_VERSION}:${workspaceId}:${range}`,
    ANALYTICS_FRESH_SECONDS,
    ANALYTICS_MAX_AGE_SECONDS,
    async () => {
      const [ai, organic, aiTraffic] = await Promise.all([
        settle(loadAiKpis(admin, workspaceId, range, ctx), 'ai kpis'),
        settle(loadOrganicKpis(admin, workspaceId, range), 'organic kpis'),
        settle(loadAiTrafficSummary(admin, workspaceId, range, ctx), 'ai traffic'),
      ]);
      return { ai, organic, aiTraffic };
    },
  );

export const GET = route({
  query: z.object({ range: z.string().optional(), only: z.string().optional() }),
}, async ({ query, db: admin, workspaceId, ws: ctx }) => {
  const range = toHomeRange(query.range ?? null);

  // A range switch, or a prefetch of one: the numbers alone, nothing else re-queried.
  if (query.only === 'analytics') {
    const analytics = await loadAnalytics(admin, workspaceId, range, ctx);
    if (analytics.refresh) after(analytics.refresh);
    return NextResponse.json(analytics.value, { headers: { 'Cache-Control': 'private, no-store' } });
  }

  // Paid sections are live and uncached: a stale review queue would offer a decision already made.
  const [analytics, sections] = await Promise.all([
    loadAnalytics(admin, workspaceId, range, ctx),
    Promise.all(homeSummarySections.list().map(async (s) => [s.key, await settle(s.load({ admin, workspaceId }), s.key)] as const)),
  ]);
  if (analytics.refresh) after(analytics.refresh);

  return NextResponse.json(
    { ...analytics.value, sections: Object.fromEntries(sections) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
});
