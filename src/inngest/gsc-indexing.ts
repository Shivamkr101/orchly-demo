/**
 * GSC indexing sync (URL Inspection API): sitemap_urls in, gsc_pages and gsc_indexing_daily out.
 * URLs are picked by priority (never inspected, then problem states daily, then indexed monthly)
 * within the property quota of 2k/day and 600/min. Inspection runs in chunked steps so a big site
 * cannot hit the serverless timeout. Single-URL inspection is synchronous in /api/organic/gsc/inspect.
 */
import { inngest } from './client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { log } from '@/lib/log';
import { getGscConnection } from '@/lib/gsc/client';
import { inspectUrl, InspectionQuotaError } from '@/lib/gsc/inspection';
import { filterTrackableWorkspaces } from '@/lib/workspace/tracking';
import { bumpIndexingVersion, coverageCounts } from '@/lib/gsc/indexing-read';
import { utcDay } from '@/lib/dates/utc';
import type { Db } from '@/lib/supabase/db';

const DAILY_CAP = 2000;     // GSC URL Inspection per-property daily quota
const DAY_MS = 86400000;
const MONTHLY_MS = 30 * DAY_MS;
const WEEKLY_MS = 7 * DAY_MS;
const CHUNK = 40;           // URLs per inspection step (≈ bounded runtime per invocation)

/**
 * How often to re-inspect an already-indexed page. Indexed pages are stable, so the monthly cadence
 * exists only to fit the 2k/day quota on large sites. When a site's whole URL set fits comfortably
 * under the daily cap there's spare quota, so we refresh indexed pages weekly instead — this keeps the
 * "indexed" count from drifting from GSC's live number (stale rows still counted as indexed after they
 * drop out). Priority-2 (not-indexed) pages are always inspected first, so this never starves them.
 */
function indexedRefreshMs(totalUrls: number): number {
  // Halve the cap as headroom (leaves budget for never-inspected + daily problem-state re-checks).
  return totalUrls <= DAILY_CAP / 2 ? WEEKLY_MS : MONTHLY_MS;
}

const admin = getSupabaseAdmin;

function isIndexed(coverage: string | null): boolean {
  const c = (coverage ?? '').toLowerCase();
  return c.includes('indexed') && !c.includes('not indexed');
}

/** Prioritized URL selection: never-inspected → problem-states (daily) → indexed (monthly), capped. */
async function selectUrlsToInspect(db: Db, workspaceId: string, siteUrl: string, cap: number): Promise<string[]> {
  const { data: feed } = await db
    .from('sitemap_urls').select('url').eq('workspace_id', workspaceId).eq('is_active', true).limit(50000);
  const urls: string[] = Array.from(new Set((feed ?? []).map((r: any) => String(r.url)).filter((u: string) => u && u !== 'null')));
  if (!urls.length) return [];

  const { data: state } = await db
    .from('gsc_pages').select('page_url, last_inspected_at, coverage_state').eq('workspace_id', workspaceId).eq('site_url', siteUrl);
  const byUrl = new Map<string, any>((state ?? []).map((s: any) => [s.page_url, s]));

  const todayStart = new Date(); todayStart.setUTCHours(0, 0, 0, 0);
  const now = Date.now();
  const indexedMaxAge = indexedRefreshMs(urls.length); // weekly for small sites, monthly for quota-bound ones

  const ranked = urls.map((u) => {
    const s = byUrl.get(u);
    if (!s || !s.last_inspected_at) return { u, prio: 1, last: 0 };           // never inspected
    const last = new Date(s.last_inspected_at).getTime();
    if (!isIndexed(s.coverage_state)) return { u, prio: last < todayStart.getTime() ? 2 : 99, last }; // problem → daily
    return { u, prio: now - last > indexedMaxAge ? 3 : 99, last };            // indexed → weekly/monthly
  }).filter((c) => c.prio < 99);

  ranked.sort((a, b) => a.prio - b.prio || a.last - b.last); // higher priority, then oldest first
  return ranked.slice(0, cap).map((c) => c.u);
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** Inspect a batch of URLs sequentially (respects per-minute limit), upserting each into gsc_pages. */
async function inspectBatch(db: Db, workspaceId: string, siteUrl: string, urls: string[]): Promise<{ inspected: number; quotaHit: boolean }> {
  const connection = await getGscConnection(db, workspaceId);
  if (!connection) throw new Error(`No GSC connection for workspace ${workspaceId}`);
  let inspected = 0;
  for (const url of urls) {
    try {
      const row = await inspectUrl(db, connection, siteUrl, url);
      await db.from('gsc_pages').upsert({
        workspace_id: workspaceId, site_url: siteUrl, page_url: url,
        ...row, last_inspected_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }, { onConflict: 'workspace_id,page_url' });
      inspected++;
    } catch (e) {
      if (e instanceof InspectionQuotaError) return { inspected, quotaHit: true };
      log.warn('Inspect failed; skipping the URL', { route: 'gsc-indexing', url, err: (e as Error).message });
    }
  }
  return { inspected, quotaHit: false };
}

/**
 * Snapshot current coverage-state counts across all known URLs for today (drives the stacked-bar chart),
 * then retire the Indexing tab's cache so the new numbers show at once.
 *
 * Counted in SQL: a plain select of gsc_pages stops at PostgREST's 1000-row cap, which under-counted
 * every snapshot of a larger site (and the tab's totals come from this snapshot).
 */
async function writeSnapshot(db: Db, workspaceId: string, siteUrl: string): Promise<void> {
  const counts = await coverageCounts(db, workspaceId, siteUrl);
  if (counts.length) {
    const today = utcDay();
    const rows = counts.map(({ coverage_state, count }) => ({ workspace_id: workspaceId, site_url: siteUrl, date: today, coverage_state, count }));
    await db.from('gsc_indexing_daily').upsert(rows, { onConflict: 'workspace_id,site_url,date,coverage_state' });
  }
  await bumpIndexingVersion(workspaceId);
}

export const gscIndexingScheduler = inngest.createFunction(
  { id: 'gsc-indexing-scheduler', name: 'GSC Indexing — Daily Scheduler' },
  { cron: '0 5 * * *' }, // 05:00 UTC
  async ({ step }) => {
    const db = admin();
    const sites = await step.run('list-sites', async () => {
      const { data: conns } = await db.from('connections').select('workspace_id').eq('provider', 'google_search_console').eq('is_active', true);
      const activeWs = new Set((conns ?? []).map((c: any) => c.workspace_id));
      const { data: cfgs } = await db.from('gsc_site_configs').select('workspace_id, site_url');
      const connected = (cfgs ?? []).filter((c: any) => activeWs.has(c.workspace_id));
      const trackable = new Set(await filterTrackableWorkspaces(db as any, connected.map((c: any) => c.workspace_id)));
      return connected.filter((c: any) => trackable.has(c.workspace_id)).map((c: any) => ({ workspaceId: c.workspace_id, siteUrl: c.site_url }));
    });
    if (!sites.length) return { message: 'No sites', fanned: 0 };
    await step.sendEvent('fan-out', sites.map((s) => ({ name: 'gsc/indexing.sync', data: s })));
    return { message: 'Indexing sync fanned out', fanned: sites.length };
  },
);

export const gscIndexingSync = inngest.createFunction(
  { id: 'gsc-indexing-sync', name: 'GSC Indexing — Site Worker', concurrency: { limit: 3 }, retries: 3 },
  { event: 'gsc/indexing.sync' },
  async ({ event, step }) => {
    const { workspaceId, siteUrl } = event.data as { workspaceId: string; siteUrl: string };
    const db = admin();

    const urls = await step.run('select-urls', () => selectUrlsToInspect(db, workspaceId, siteUrl, DAILY_CAP));
    if (!urls.length) {
      await step.run('snapshot', () => writeSnapshot(db, workspaceId, siteUrl));
      return { siteUrl, inspected: 0, message: 'nothing to inspect' };
    }

    const batches = chunk(urls, CHUNK);
    let inspected = 0;
    let quotaHit = false;
    for (let i = 0; i < batches.length && !quotaHit; i++) {
      const r = await step.run(`inspect-${i}`, () => inspectBatch(db, workspaceId, siteUrl, batches[i]));
      inspected += r.inspected;
      quotaHit = r.quotaHit;
      /*
       * Snapshot after EVERY batch, not only at the end.
       *
       * A full run takes ~10 minutes, and the pages table and KPI cards fill as each batch lands
       * while the chart stayed on "No indexing snapshots yet" for the whole time. Two of three
       * panels working reads as broken, not as in progress.
       *
       * Safe to repeat: writeSnapshot upserts on (workspace, site, date, coverage_state) and
       * recounts from gsc_pages each time, so every call rewrites today's row with the totals so
       * far and the last one lands on the final numbers.
       */
      await step.run(`snapshot-${i}`, () => writeSnapshot(db, workspaceId, siteUrl));
    }

    // Final pass, so a run that inspected nothing new still refreshes today's point.
    await step.run('snapshot', () => writeSnapshot(db, workspaceId, siteUrl));
    return { siteUrl, inspected, quotaHit, capped: quotaHit || urls.length >= DAILY_CAP };
  },
);
