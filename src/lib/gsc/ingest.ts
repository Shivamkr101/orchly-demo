/**
 * GSC → Tinybird ingest. Fetches the atomic cube [date,query,page,country,device], the accurate
 * totals [date,country,device] and the accurate per-page totals [date,page] for a (site, date-range),
 * appends them as a new version (one ingested_at for the whole write), then commits that version per
 * day in slice_commits. Readers take only the committed version, so a re-sync or a retry never double
 * counts, and nothing is deleted (src/lib/tinybird/commits.ts explains the sequence).
 */
import { toTbDateTime, type GscFactEvent, type GscPageEvent, type GscTotalsEvent } from '@/lib/tinybird/events';
import { buildCommitRows, commitSlices, ingestForCommit, RowCounter } from '@/lib/tinybird/commits';
import { getGscConnection, querySearchAnalytics, streamSearchAnalytics, type GscConnection, type GscRow } from './client';
import type { Db } from '@/lib/supabase/db';

const FACT_DIMENSIONS = ['date', 'query', 'page', 'country', 'device'];
const TOTALS_DIMENSIONS = ['date', 'country', 'device'];
/*
 * Per-page totals, asked for separately. Google drops anonymised queries from any query-level response,
 * so summing the cube per page undercounts clicks badly, often by about half. A [date, page] request
 * keeps them and matches Search Console's Pages report. Pages reads it.
 */
const PAGE_DIMENSIONS = ['date', 'page'];

const norm = (s: string | undefined) => (s ?? '').toLowerCase();

function mapFactRows(rows: GscRow[], ctx: { workspaceId: string; siteUrl: string; ingestedAt: string }): GscFactEvent[] {
  return rows.map((r) => {
    const [date, query, page, country, device] = r.keys;
    const impressions = Math.round(r.impressions || 0);
    return {
      workspace_id: ctx.workspaceId,
      site_url: ctx.siteUrl,
      date,
      query: query ?? '',
      page: page ?? '',
      country: norm(country),
      device: norm(device),
      clicks: Math.round(r.clicks || 0),
      impressions,
      sum_position: (r.position || 0) * impressions,
      ingested_at: ctx.ingestedAt,
    };
  });
}

function mapTotalsRows(rows: GscRow[], ctx: { workspaceId: string; siteUrl: string; ingestedAt: string }): GscTotalsEvent[] {
  return rows.map((r) => {
    const [date, country, device] = r.keys;
    const impressions = Math.round(r.impressions || 0);
    return {
      workspace_id: ctx.workspaceId,
      site_url: ctx.siteUrl,
      date,
      country: norm(country),
      device: norm(device),
      clicks: Math.round(r.clicks || 0),
      impressions,
      sum_position: (r.position || 0) * impressions,
      ingested_at: ctx.ingestedAt,
    };
  });
}

function mapPageRows(rows: GscRow[], ctx: { workspaceId: string; siteUrl: string; ingestedAt: string }): GscPageEvent[] {
  return rows.map((r) => {
    const [date, page] = r.keys;
    const impressions = Math.round(r.impressions || 0);
    return {
      workspace_id: ctx.workspaceId,
      site_url: ctx.siteUrl,
      date,
      page: page ?? '',
      clicks: Math.round(r.clicks || 0),
      impressions,
      sum_position: (r.position || 0) * impressions,
      ingested_at: ctx.ingestedAt,
    };
  });
}

/** Stream the per-page totals for a range into gsc_page_daily. At most pages x days rows. */
async function ingestPageRows(
  admin: Db,
  connection: GscConnection,
  opts: { siteUrl: string; startDate: string; endDate: string; dataState?: 'all' | 'final' },
  ctx: { workspaceId: string; siteUrl: string; ingestedAt: string },
  counter: RowCounter,
): Promise<number> {
  let rows = 0;
  for await (const page of streamSearchAnalytics(admin, connection, { ...opts, dimensions: PAGE_DIMENSIONS })) {
    const events = mapPageRows(page, ctx);
    await ingestForCommit('gsc_page_daily', events);
    counter.add('gsc_page_daily', events);
    rows += events.length;
  }
  return rows;
}

/**
 * Rebuild ONLY the per-page totals for a range: refetch them as a new version and commit it for
 * gsc_page_daily alone. For backfilling sites synced before gsc_page_daily existed, without re-pulling
 * the whole cube.
 */
export async function syncSitePages(
  admin: Db,
  params: { workspaceId: string; siteUrl: string; startDate: string; endDate: string; connection?: GscConnection },
): Promise<number> {
  const { workspaceId, siteUrl, startDate, endDate } = params;
  const connection = params.connection ?? (await getGscConnection(admin, workspaceId));
  if (!connection) throw new Error(`No active GSC connection for workspace ${workspaceId}`);
  const ingestedAt = toTbDateTime(new Date());
  const counter = new RowCounter();
  const rows = await ingestPageRows(admin, connection, { siteUrl, startDate, endDate }, { workspaceId, siteUrl, ingestedAt }, counter);
  await commitSlices(buildCommitRows({
    workspaceId, sourceKey: siteUrl, version: ingestedAt, startDate, endDate, datasources: ['gsc_page_daily'], counter,
  }));
  return rows;
}

export interface SyncRangeResult {
  factRows: number;
  totalsRows: number;
  pageRows: number;
}

/**
 * Fetch cube + totals + per-page totals for one site over [startDate, endDate], append them as one new
 * version, then commit every day of the range (days Google returned nothing for included, so they read
 * empty). The same call serves the daily re-sync, the backfill and a retry: a re-run of the same range
 * writes a newer version and commits it, and the older one stops being read. `dataState` 'all' pulls
 * still-revising recent data.
 */
export async function syncSiteRange(
  admin: Db,
  params: {
    workspaceId: string;
    siteUrl: string;
    startDate: string;
    endDate: string;
    dataState?: 'all' | 'final';
    connection?: GscConnection;
  },
): Promise<SyncRangeResult> {
  const { workspaceId, siteUrl, startDate, endDate, dataState } = params;
  const connection = params.connection ?? (await getGscConnection(admin, workspaceId));
  if (!connection) throw new Error(`No active GSC connection for workspace ${workspaceId}`);

  // One version for the whole write. A retry (Inngest re-runs the step) gets a newer one.
  const ingestedAt = toTbDateTime(new Date());
  const ctx = { workspaceId, siteUrl, ingestedAt };
  const counter = new RowCounter();

  // Totals are one row per (date, country, device) — small enough to collect in one go.
  const totalsRowsRaw = await querySearchAnalytics(admin, connection, {
    siteUrl, startDate, endDate, dimensions: TOTALS_DIMENSIONS, dataState,
  });
  const totalsEvents = mapTotalsRows(totalsRowsRaw, ctx);
  await ingestForCommit('gsc_totals_daily', totalsEvents);
  counter.add('gsc_totals_daily', totalsEvents);

  const pageRows = await ingestPageRows(admin, connection, { siteUrl, startDate, endDate, dataState }, ctx, counter);

  // Facts: ingest each GSC page as it arrives, so peak memory is one page, not the whole day.
  let factRows = 0;
  for await (const page of streamSearchAnalytics(admin, connection, {
    siteUrl, startDate, endDate, dimensions: FACT_DIMENSIONS, dataState,
  })) {
    const events = mapFactRows(page, ctx);
    await ingestForCommit('gsc_facts', events);
    counter.add('gsc_facts', events);
    factRows += events.length;
  }

  // Everything landed: make this version the one readers see. A failure before this line leaves the
  // previous version in place and this one unread; the retry writes and commits a newer one.
  await commitSlices(buildCommitRows({
    workspaceId, sourceKey: siteUrl, version: ingestedAt, startDate, endDate,
    datasources: ['gsc_totals_daily', 'gsc_page_daily', 'gsc_facts'], counter,
  }));

  return { factRows, totalsRows: totalsEvents.length, pageRows };
}
