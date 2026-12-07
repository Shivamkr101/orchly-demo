/**
 * Google Search Console to Tinybird sync. The daily cron re-syncs a trailing window because GSC keeps
 * revising the last ~3 days; the backfill fans out weekly windows on first connect; gscSiteSync is the
 * worker, concurrency-limited and throttled for Google's shared API quota. Bookkeeping
 * (gsc_sync_status), config and OAuth stay in Postgres.
 */
import { inngest } from './client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { syncSiteRange } from '@/lib/gsc/ingest';
import { GSC_PROVIDER, isPermanentGoogleError } from '@/lib/gsc/client';
import { NonRetriableError } from 'inngest';
import { bumpDataVersion } from '@/lib/cache/redis-cache';
import { GIVE_UP_AFTER_FAILURES } from '@/lib/organic/sync-state';
import { filterTrackableWorkspaces } from '@/lib/workspace/tracking';
import type { TablesInsert } from '@/types/database';
import { utcDay } from '@/lib/dates/utc';
import type { Db } from '@/lib/supabase/db';

const BACKFILL_MONTHS = 12; // first-connect backfill cap (GSC retains 16mo)
const RESYNC_WINDOW_DAYS = 4; // trailing days re-pulled daily (GSC revises recent data)
const GSC_LAG_DAYS = 2; // GSC data is ~2 days behind
// A site that has never synced gets a full backfill from the daily cron. That self-heal has no exit: a site
// the customer's Google account cannot read (403) fails every day-job, never records a success, and so gets
// re-backfilled tomorrow, forever. One such site accumulated 3,878 consecutive failures and was re-queueing
// ~366 doomed jobs a night. Past GIVE_UP_AFTER_FAILURES the scheduler leaves it alone until a success or a
// reconnect resets the counter. The threshold is shared with deriveSyncState() so the dashboard tells the
// customer we stopped at exactly the point we actually stopped.

const admin = getSupabaseAdmin;

function daysAgo(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d;
}

interface SiteSyncEvent {
  workspaceId: string;
  siteUrl: string;
  startDate: string;
  endDate: string;
  dataState: 'all' | 'final';
  reason: 'daily' | 'backfill';
  /**
   * Ignored; older queued events may still carry it. Every write appends a new version and commits
   * it (src/lib/tinybird/commits.ts), so there is no slice to delete first either way.
   */
  replace?: boolean;
}

/** All tracked GSC sites (one row per site_config). */
async function listTrackedSites(db: Db): Promise<{ workspaceId: string; siteUrl: string }[]> {
  // Only sites whose workspace has an active GSC connection.
  const { data: conns } = await db
    .from('connections')
    .select('workspace_id')
    .eq('provider', GSC_PROVIDER)
    .eq('is_active', true);
  const activeWs = new Set((conns ?? []).map((c: any) => c.workspace_id));

  const { data: sites, error } = await db.from('gsc_site_configs').select('workspace_id, site_url');
  if (error) throw new Error(`listTrackedSites failed: ${error.message}`);
  const connected = (sites ?? []).filter((s: any) => activeWs.has(s.workspace_id));
  // Recurring tracking off (cancelled / unpaid / demo) means no scheduled sync.
  const trackable = new Set(await filterTrackableWorkspaces(db as any, connected.map((s: any) => s.workspace_id)));
  return connected
    .filter((s: any) => trackable.has(s.workspace_id))
    .map((s: any) => ({ workspaceId: s.workspace_id, siteUrl: s.site_url }));
}

async function recordSyncResult(
  db: Db,
  workspaceId: string,
  siteUrl: string,
  outcome: { ok: true; lastDate: string } | { ok: false; error: string },
): Promise<void> {
  const base = { workspace_id: workspaceId, site_url: siteUrl, updated_at: new Date().toISOString() };
  const { data: existing } = await db
    .from('gsc_sync_status')
    .select('id, consecutive_failures, last_sync_date')
    .eq('workspace_id', workspaceId)
    .eq('site_url', siteUrl)
    .maybeSingle();

  // last_sync_date only ever advances (backfill day-jobs arrive out of order).
  const prevDate = (existing as any)?.last_sync_date as string | null;
  const nextDate = outcome.ok && (!prevDate || outcome.lastDate > prevDate) ? outcome.lastDate : prevDate;

  const patch: TablesInsert<'gsc_sync_status'> = outcome.ok
    ? {
        ...base,
        last_sync_date: nextDate,
        last_successful_sync: new Date().toISOString(),
        sync_status: 'completed',
        error_message: null,
        consecutive_failures: 0,
      }
    : {
        ...base,
        sync_status: 'failed',
        error_message: outcome.error.slice(0, 500),
        consecutive_failures: ((existing as any)?.consecutive_failures ?? 0) + 1,
      };

  if (existing) {
    await db.from('gsc_sync_status').update(patch).eq('id', (existing as any).id);
  } else {
    await db.from('gsc_sync_status').insert(patch);
  }
}

/** Daily scheduler: re-sync the trailing window for every tracked site. */
export const gscDailySync = inngest.createFunction(
  { id: 'gsc-daily-sync', name: 'GSC Daily Sync → Tinybird' },
  { cron: '0 4 * * *' }, // 04:00 UTC (after GSC data settles)
  async ({ step }) => {
    const db = admin();
    const sites = await step.run('list-tracked-sites', () => listTrackedSites(db));
    if (!sites.length) return { message: 'No tracked GSC sites', fanned: 0 };

    // Split three ways: never-synced sites get a full backfill (self-heal on first connect), synced sites a
    // daily window, and sites stuck failing get NOTHING until someone fixes the connection.
    const { neverSynced, synced, givenUp } = await step.run('classify-sites', async () => {
      const { data: statuses } = await db
        .from('gsc_sync_status')
        .select('workspace_id, site_url, last_successful_sync, consecutive_failures');
      const key = (ws: string, url: string) => `${ws}|${url}`;
      const done = new Set(
        (statuses ?? [])
          .filter((s: any) => s.last_successful_sync)
          .map((s: any) => key(s.workspace_id, s.site_url)),
      );
      const stuck = new Set(
        (statuses ?? [])
          .filter((s: any) => !s.last_successful_sync && (s.consecutive_failures ?? 0) >= GIVE_UP_AFTER_FAILURES)
          .map((s: any) => key(s.workspace_id, s.site_url)),
      );
      const live = sites.filter((s) => !stuck.has(key(s.workspaceId, s.siteUrl)));
      return {
        neverSynced: live.filter((s) => !done.has(key(s.workspaceId, s.siteUrl))),
        synced: live.filter((s) => done.has(key(s.workspaceId, s.siteUrl))),
        givenUp: sites.length - live.length,
      };
    });

    // One event PER DAY per site, not one covering the whole window: a single day of the facts cube is
    // already the biggest thing a job handles for a large site, and a 4-day range multiplied that by 4
    // (API pages and memory). Per-day also means one bad day retries alone.
    const days: string[] = [];
    for (let i = GSC_LAG_DAYS + RESYNC_WINDOW_DAYS; i >= GSC_LAG_DAYS; i--) days.push(utcDay(daysAgo(i)));
    const start = days[0];
    const end = days[days.length - 1];

    if (synced.length) {
      await step.sendEvent('fan-out-daily', synced.flatMap((s) => days.map((day) => ({
        name: 'gsc/site.sync',
        data: {
          workspaceId: s.workspaceId, siteUrl: s.siteUrl, startDate: day, endDate: day,
          dataState: 'all', reason: 'daily',
        } as SiteSyncEvent,
      }))));
    }
    if (neverSynced.length) {
      await step.sendEvent('fan-out-first-backfill', neverSynced.map((s) => ({
        name: 'gsc/backfill.requested', data: { workspaceId: s.workspaceId, siteUrl: s.siteUrl },
      })));
    }

    return { message: 'Daily GSC sync fanned out', dailyWindow: synced.length, backfilled: neverSynced.length, givenUp, window: { start, end } };
  },
);

/**
 * Backfill: fan out one `gsc/site.sync` PER DAY over BACKFILL_MONTHS (newest first). Per-day steps stay
 * small (no Vercel timeout) and a transient GSC error retries just that day. Nothing is cleared first:
 * each day-job commits its own version, which replaces whatever an earlier backfill or re-sync wrote
 * for that day (a day Google has nothing for is committed empty).
 */
export const gscBackfill = inngest.createFunction(
  { id: 'gsc-backfill', name: 'GSC Backfill → Tinybird' },
  { event: 'gsc/backfill.requested' },
  async ({ event, step }) => {
    const { workspaceId, siteUrl, manual } = event.data as { workspaceId: string; siteUrl: string; manual?: boolean };
    if (!workspaceId || !siteUrl) throw new Error('gsc/backfill.requested requires workspaceId + siteUrl');

    // A user-initiated backfill (reconnect / "sync now") is the way back for a site the scheduler gave up on:
    // clear the counter so tonight's cron sees it as a normal never-synced site again. The scheduler's own
    // self-heal never sets manual, so it can't reset a site into looping forever.
    if (manual) {
      await step.run('clear-give-up', async () => {
        await admin().from('gsc_sync_status').update({ consecutive_failures: 0 }).eq('workspace_id', workspaceId).eq('site_url', siteUrl);
      });
    }

    const rangeEnd = daysAgo(GSC_LAG_DAYS);
    const rangeStart = new Date(rangeEnd);
    rangeStart.setUTCMonth(rangeStart.getUTCMonth() - BACKFILL_MONTHS);

    // One event per day, newest first.
    const days: string[] = [];
    for (let d = new Date(rangeEnd); d >= rangeStart; d.setUTCDate(d.getUTCDate() - 1)) {
      days.push(utcDay(d));
    }

    await step.sendEvent(
      'fan-out-backfill',
      days.map((day) => ({
        name: 'gsc/site.sync',
        data: {
          workspaceId,
          siteUrl,
          startDate: day,
          endDate: day,
          dataState: 'final',
          reason: 'backfill',
        } as SiteSyncEvent,
      })),
    );
    return { message: 'Backfill fanned out', days: days.length, months: BACKFILL_MONTHS };
  },
);

/** Worker: sync one (site, date-range) into Tinybird. Concurrency/throttle protect Google's API quota. */
export const gscSiteSync = inngest.createFunction(
  {
    id: 'gsc-site-sync',
    name: 'GSC Site Sync Worker',
    concurrency: { limit: 5 }, // global cap — Google's quota is shared across all workspaces
    throttle: { limit: 120, period: '1m' }, // cap sync starts/min
    retries: 4,
  },
  { event: 'gsc/site.sync' },
  async ({ event, step }) => {
    const { workspaceId, siteUrl, startDate, endDate, dataState } = event.data as SiteSyncEvent;
    const db = admin();

    try {
      const result = await step.run('sync-range', () =>
        syncSiteRange(db, { workspaceId, siteUrl, startDate, endDate, dataState }),
      );
      await step.run('record-success', async () => {
        await recordSyncResult(db, workspaceId, siteUrl, { ok: true, lastDate: endDate });
        // New rows are in Tinybird, so every cached dashboard answer for this workspace is now out of
        // date. Bumping the version retires them immediately instead of waiting out their TTL. Page 360
        // reads GSC too, so its version moves with Organic.
        await Promise.all([bumpDataVersion(workspaceId, 'organic'), bumpDataVersion(workspaceId, 'pages')]);
      });
      return { siteUrl, range: { startDate, endDate }, ...result };
    } catch (err: any) {
      // Record the failure for observability, then rethrow so Inngest retries with backoff.
      await step.run('record-failure', () =>
        recordSyncResult(db, workspaceId, siteUrl, { ok: false, error: err?.message ?? String(err) }),
      );
      // 401/403/404 means the customer's Google account can't read this site. Burning four more attempts
      // against Google changes nothing, so fail the run outright.
      if (isPermanentGoogleError(err)) throw new NonRetriableError(err?.message ?? String(err), { cause: err });
      throw err;
    }
  },
);
