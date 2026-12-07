/**
 * Google Analytics 4 to Tinybird sync, mirroring gsc-sync.ts: a daily cron re-syncs the trailing
 * window (never-synced properties backfill in full), a backfill fans out one `ga/property.sync` per
 * window, and gaPropertySync is the throttled worker that respects Google's shared API quota. Each
 * window commits its own version, so nothing is cleared first (src/lib/tinybird/commits.ts).
 */
import { inngest } from './client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { syncPropertyRange } from '@/lib/ga4/ingest';
import { GA_PROVIDER } from '@/lib/ga4/client';
import { isPermanentGoogleError } from '@/lib/gsc/client';
import { NonRetriableError } from 'inngest';
import { bumpDataVersion } from '@/lib/cache/redis-cache';
import { GIVE_UP_AFTER_FAILURES } from '@/lib/organic/sync-state';
import { filterTrackableWorkspaces } from '@/lib/workspace/tracking';
import type { TablesInsert } from '@/types/database';
import { utcDay } from '@/lib/dates/utc';
import type { Db } from '@/lib/supabase/db';

const BACKFILL_MONTHS = 14; // GA4 standard retains ~14 months
const RESYNC_WINDOW_DAYS = 3; // trailing days re-pulled daily (GA4 data settles)
const GA_LAG_DAYS = 2;
// See gsc-sync.ts: the never-synced self-heal has no exit on its own, so a property the customer's Google
// account can't read would be re-backfilled every night forever. Threshold shared with deriveSyncState().
// Backfill chunk size. One job per CALENDAR DAY meant ~420 Inngest runs and ~3,800 Data API calls for a
// single connect, because every job re-pays the fixed cost of 9 reports (2 cubes + 7 breakdowns) for one
// day's worth of rows. `date` is a dimension on every report, so a range returns exactly the same rows in
// the same 9 calls: chunking is free accuracy-wise and ~14x cheaper. Two weeks keeps a single job well
// inside the 800s function budget even for a property with a large page cube.
const BACKFILL_CHUNK_DAYS = 14;

const admin = getSupabaseAdmin;
function daysAgo(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d;
}

interface PropertySyncEvent {
  workspaceId: string;
  propertyId: string;
  startDate: string;
  endDate: string;
  reason: 'daily' | 'backfill';
  /** Ignored; older queued events may still carry it (see SiteSyncEvent in gsc-sync.ts). */
  replace?: boolean;
}

/**
 * Tracked GA4 properties: live workspaces with an active google_analytics connection that has a
 * property_id. Paused or unpaid workspaces are skipped, like every other scheduled sync.
 */
async function listTrackedProperties(db: Db): Promise<{ workspaceId: string; propertyId: string }[]> {
  const { data, error } = await db
    .from('connections')
    .select('workspace_id, config')
    .eq('provider', GA_PROVIDER)
    .eq('is_active', true);
  if (error) throw new Error(`listTrackedProperties failed: ${error.message}`);
  const props = (data ?? [])
    .map((c: any) => ({ workspaceId: c.workspace_id, propertyId: c.config?.property_id ? String(c.config.property_id) : '' }))
    .filter((p) => p.propertyId);
  const live = new Set(await filterTrackableWorkspaces(db, props.map((p) => p.workspaceId)));
  return props.filter((p) => live.has(p.workspaceId));
}

async function recordSyncResult(
  db: Db,
  workspaceId: string,
  propertyId: string,
  outcome: { ok: true; lastDate: string } | { ok: false; error: string },
): Promise<void> {
  const { data: existing } = await db
    .from('ga_sync_status')
    .select('id, consecutive_failures, last_sync_date')
    .eq('workspace_id', workspaceId)
    .eq('property_id', propertyId)
    .maybeSingle();

  const prevDate = (existing as any)?.last_sync_date as string | null;
  const nextDate = outcome.ok && (!prevDate || outcome.lastDate > prevDate) ? outcome.lastDate : prevDate;
  const base = { workspace_id: workspaceId, property_id: propertyId, updated_at: new Date().toISOString() };
  const patch: TablesInsert<'ga_sync_status'> = outcome.ok
    ? { ...base, last_sync_date: nextDate, last_successful_sync: new Date().toISOString(), sync_status: 'completed', error_message: null, consecutive_failures: 0 }
    : { ...base, sync_status: 'failed', error_message: outcome.error.slice(0, 500), consecutive_failures: ((existing as any)?.consecutive_failures ?? 0) + 1 };

  if (existing) await db.from('ga_sync_status').update(patch).eq('id', (existing as any).id);
  else await db.from('ga_sync_status').insert(patch);
}

/** Daily scheduler: trailing re-sync for synced properties; full backfill for never-synced ones. */
export const gaDailySync = inngest.createFunction(
  { id: 'ga4-daily-sync', name: 'GA4 Daily Sync → Tinybird' },
  { cron: '0 5 * * *' }, // 05:00 UTC (after GA4 data settles; staggered vs GSC at 04:00)
  async ({ step }) => {
    const db = admin();
    const props = await step.run('list-tracked-properties', () => listTrackedProperties(db));
    if (!props.length) return { message: 'No tracked GA4 properties', fanned: 0 };

    const { neverSynced, synced, givenUp } = await step.run('classify-properties', async () => {
      const { data: statuses } = await db.from('ga_sync_status').select('workspace_id, property_id, last_successful_sync, consecutive_failures');
      const key = (ws: string, pid: string) => `${ws}|${pid}`;
      const done = new Set((statuses ?? []).filter((s: any) => s.last_successful_sync).map((s: any) => key(s.workspace_id, s.property_id)));
      const stuck = new Set(
        (statuses ?? [])
          .filter((s: any) => !s.last_successful_sync && (s.consecutive_failures ?? 0) >= GIVE_UP_AFTER_FAILURES)
          .map((s: any) => key(s.workspace_id, s.property_id)),
      );
      const live = props.filter((p) => !stuck.has(key(p.workspaceId, p.propertyId)));
      return {
        neverSynced: live.filter((p) => !done.has(key(p.workspaceId, p.propertyId))),
        synced: live.filter((p) => done.has(key(p.workspaceId, p.propertyId))),
        givenUp: props.length - live.length,
      };
    });

    // ONE job for the whole trailing window, not one per day. A day of GA4 is small, and per-day meant
    // paying 9 reports four times over for the same handful of rows.
    const start = utcDay(daysAgo(GA_LAG_DAYS + RESYNC_WINDOW_DAYS));
    const end = utcDay(daysAgo(GA_LAG_DAYS));

    if (synced.length) {
      await step.sendEvent('fan-out-daily', synced.map((p) => ({
        name: 'ga/property.sync',
        data: { workspaceId: p.workspaceId, propertyId: p.propertyId, startDate: start, endDate: end, reason: 'daily' } as PropertySyncEvent,
      })));
    }
    if (neverSynced.length) {
      await step.sendEvent('fan-out-first-backfill', neverSynced.map((p) => ({
        name: 'ga/backfill.requested', data: { workspaceId: p.workspaceId, propertyId: p.propertyId },
      })));
    }
    return { message: 'Daily GA4 sync fanned out', dailyWindow: synced.length, backfilled: neverSynced.length, givenUp, window: { start, end } };
  },
);

/** Backfill: fan out one `ga/property.sync` per chunk; each chunk commits its own version. */
export const gaBackfill = inngest.createFunction(
  { id: 'ga4-backfill', name: 'GA4 Backfill → Tinybird' },
  { event: 'ga/backfill.requested' },
  async ({ event, step }) => {
    const { workspaceId, propertyId, manual } = event.data as { workspaceId: string; propertyId: string; manual?: boolean };
    if (!workspaceId || !propertyId) throw new Error('ga/backfill.requested requires workspaceId + propertyId');

    // See gsc-sync.ts: an explicit reconnect clears give-up state; the scheduler's self-heal never does.
    if (manual) {
      await step.run('clear-give-up', async () => {
        await admin().from('ga_sync_status').update({ consecutive_failures: 0 }).eq('workspace_id', workspaceId).eq('property_id', propertyId);
      });
    }

    const rangeEnd = daysAgo(GA_LAG_DAYS);
    const rangeStart = new Date(rangeEnd);
    rangeStart.setUTCMonth(rangeStart.getUTCMonth() - BACKFILL_MONTHS);

    // Chunked windows, newest first, so the dashboard fills from the recent end while the tail loads.
    const chunks: { startDate: string; endDate: string }[] = [];
    for (let end = new Date(rangeEnd); end >= rangeStart; end.setUTCDate(end.getUTCDate() - BACKFILL_CHUNK_DAYS)) {
      const start = new Date(end);
      start.setUTCDate(start.getUTCDate() - (BACKFILL_CHUNK_DAYS - 1));
      chunks.push({ startDate: utcDay(start < rangeStart ? rangeStart : start), endDate: utcDay(end) });
    }

    await step.sendEvent('fan-out-backfill', chunks.map((c) => ({
      name: 'ga/property.sync',
      data: { workspaceId, propertyId, startDate: c.startDate, endDate: c.endDate, reason: 'backfill' } as PropertySyncEvent,
    })));
    return { message: 'GA4 backfill fanned out', chunks: chunks.length, chunkDays: BACKFILL_CHUNK_DAYS, months: BACKFILL_MONTHS };
  },
);

/** Worker: sync one (property, date-range) into Tinybird. Concurrency/throttle protect Google's quota. */
export const gaPropertySync = inngest.createFunction(
  {
    id: 'ga4-property-sync',
    name: 'GA4 Property Sync Worker',
    concurrency: { limit: 4 }, // global cap — each call makes ~9 runReport requests
    throttle: { limit: 60, period: '1m' },
    retries: 4,
  },
  { event: 'ga/property.sync' },
  async ({ event, step }) => {
    const { workspaceId, propertyId, startDate, endDate } = event.data as PropertySyncEvent;
    const db = admin();
    try {
      const result = await step.run('sync-range', () => syncPropertyRange(db, { workspaceId, propertyId, startDate, endDate }));
      await step.run('record-success', async () => {
        await recordSyncResult(db, workspaceId, propertyId, { ok: true, lastDate: endDate });
        // See gsc-sync.ts: retires this workspace's cached Organic and Page 360 reads.
        await Promise.all([bumpDataVersion(workspaceId, 'organic'), bumpDataVersion(workspaceId, 'pages')]);
      });
      return { propertyId, range: { startDate, endDate }, ...result };
    } catch (err: any) {
      await step.run('record-failure', () => recordSyncResult(db, workspaceId, propertyId, { ok: false, error: err?.message ?? String(err) }));
      // 401/403/404 from Google is the customer's to fix; retrying just burns quota and runs.
      if (isPermanentGoogleError(err)) throw new NonRetriableError(err?.message ?? String(err), { cause: err });
      throw err;
    }
  },
);
