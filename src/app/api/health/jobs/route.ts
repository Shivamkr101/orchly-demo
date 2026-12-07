// Background-job health, polled by Better Stack (docs/platform/observability.md). Catches the failures
// a heartbeat cannot: a pg_cron job whose last run failed, pg_cron itself stopping, and prompt tracking
// stuck while its orchestrator still finishes cleanly (the monitoring_job_health function). 200 when
// healthy, 503 when not. The body names what failed only for `Authorization: Bearer
// <HEALTH_CHECK_SECRET>`; anyone else gets the status code alone.
import { route } from '@/lib/route';
import { log } from '@/lib/log';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { safeEqual } from '@/lib/security/safe-equal';

const logger = log.child({ route: 'health/jobs' });

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface JobHealth {
  failed_cron_jobs: string[];
  cron_idle: boolean;
  overdue_prompts: number;
}

const NO_STORE = { 'Cache-Control': 'no-store' };

function answer(failing: string[], detailed: boolean): Response {
  const status = failing.length ? 503 : 200;
  if (!detailed) return new Response(null, { status, headers: NO_STORE });
  return Response.json(failing.length ? { status: 'down', failing } : { status: 'ok' }, { status, headers: NO_STORE });
}

export const GET = route({ access: 'public' }, async ({ req }) => {
  const detailed = safeEqual(req.headers.get('authorization')?.replace(/^Bearer\s+/i, ''), process.env.HEALTH_CHECK_SECRET);
  const { data, error } = await getSupabaseAdmin()
    .rpc('monitoring_job_health')
    .abortSignal(AbortSignal.timeout(8000));
  if (error || !data) {
    logger.warn('check failed', { error: error?.message });
    return answer(['check'], detailed);
  }
  const health = data as unknown as JobHealth;
  const failing = [
    ...health.failed_cron_jobs.map((job) => `cron:${job}`),
    ...(health.cron_idle ? ['cron:idle'] : []),
    ...(health.overdue_prompts > 0 ? [`prompts-overdue:${health.overdue_prompts}`] : []),
  ];
  // Logged as well, so an operator without the secret can still see what failed.
  if (failing.length) logger.warn('jobs unhealthy', { failing });
  return answer(failing, detailed);
});
