// Liveness of the data layer, polled by Better Stack (docs/platform/observability.md). One cheap query
// each against Supabase and the analytics store: 200 when both answer, 503 naming the ones that did
// not. Public and unauthenticated, so it says nothing beyond the check names.
import { analyticsCheck } from '@/lib/analytics/health';
import { route } from '@/lib/route';
import { log } from '@/lib/log';
import { supabaseCheck } from '@/lib/supabase/health';

const logger = log.child({ route: 'health' });

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 5000;

export const GET = route({ access: 'public' }, async () => {
  // The analytics check is named after its backend ("tinybird" or "clickhouse").
  const store = analyticsCheck(TIMEOUT_MS);
  const checks = { supabase: () => supabaseCheck(TIMEOUT_MS), [store.name]: store.run };
  const results = await Promise.allSettled(Object.values(checks).map((check) => check()));
  const failing = Object.keys(checks).filter((_, i) => results[i].status === 'rejected');
  results.forEach((r, i) => {
    if (r.status === 'rejected') logger.warn('check failed', { check: Object.keys(checks)[i], error: r.reason?.message });
  });
  return Response.json(
    failing.length ? { status: 'down', failing } : { status: 'ok' },
    { status: failing.length ? 503 : 200, headers: { 'Cache-Control': 'no-store' } },
  );
});
