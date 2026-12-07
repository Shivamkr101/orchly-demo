/**
 * GA4 → Tinybird ingest. Per (property, range): the traffic cube, the events cube, and one [date,dim]
 * report per dimension, the only source of EXACT uniques (active_users, new_users); additive metrics
 * sum and ratios derive on read. Appended as one version and committed per day in slice_commits, so
 * readers switch at once and a retry never double counts. source_engine + is_sampled keep it BQ-ready.
 */
import { toTbDateTime, type GaTrafficEvent, type GaEventEvent, type GaBreakdownEvent } from '@/lib/tinybird/events';
import { buildCommitRows, commitSlices, ingestForCommit, RowCounter } from '@/lib/tinybird/commits';
import { getGaConnection, runReport, type GaConnection, type GaReportRow } from './client';
import { toAlpha3 } from './country-codes';
import type { Db } from '@/lib/supabase/db';

const SOURCE_ENGINE = 'data_api';

// GA4 Data API dimension/metric names (see api-schema). conversions is deprecated → keyEvents.
// country uses `countryId` (ISO alpha-2) → normalized to lowercase alpha-3 at ingest to match GSC.
const TRAFFIC_DIMS = ['date', 'pagePath', 'deviceCategory', 'countryId', 'sessionDefaultChannelGroup', 'sessionSource', 'sessionMedium'];
const TRAFFIC_METRICS = ['sessions', 'activeUsers', 'newUsers', 'screenPageViews', 'engagedSessions', 'userEngagementDuration', 'eventCount', 'keyEvents', 'totalRevenue', 'purchaseRevenue'];
const EVENTS_DIMS = ['date', 'eventName', 'isKeyEvent', 'pagePath', 'deviceCategory', 'countryId', 'sessionDefaultChannelGroup', 'sessionSource', 'sessionMedium'];
const EVENTS_METRICS = ['eventCount', 'eventValue', 'totalRevenue'];
// Breakdowns reuse the traffic metric set (so uniques are exact at each single-dimension grain).
const BREAKDOWNS: { dimension: string; gaDim: string | null }[] = [
  { dimension: 'total', gaDim: null },
  { dimension: 'page', gaDim: 'pagePath' },
  { dimension: 'source', gaDim: 'sessionSource' },
  { dimension: 'medium', gaDim: 'sessionMedium' },
  { dimension: 'channel', gaDim: 'sessionDefaultChannelGroup' },
  { dimension: 'country', gaDim: 'countryId' },
  { dimension: 'device', gaDim: 'deviceCategory' },
];

/** GA4 date dimension 'YYYYMMDD' → 'YYYY-MM-DD'. */
const gaDate = (s: string) => (s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s);

interface Ctx { workspaceId: string; propertyId: string; ingestedAt: string; sampled: 0 | 1 }

function mapTraffic(rows: GaReportRow[], ctx: Ctx): GaTrafficEvent[] {
  return rows.map((r) => {
    const [date, page, device, country, channel, source, medium] = r.dims;
    const m = r.metrics;
    return {
      workspace_id: ctx.workspaceId, property_id: ctx.propertyId, date: gaDate(date),
      page: page ?? '', device: device ?? '', country: toAlpha3(country ?? ''), channel: channel ?? '', source: source ?? '', medium: medium ?? '',
      sessions: Math.round(m[0] || 0), active_users: Math.round(m[1] || 0), new_users: Math.round(m[2] || 0),
      screen_page_views: Math.round(m[3] || 0), engaged_sessions: Math.round(m[4] || 0), user_engagement_duration: m[5] || 0,
      event_count: Math.round(m[6] || 0), key_events: m[7] || 0, total_revenue: m[8] || 0, purchase_revenue: m[9] || 0,
      source_engine: SOURCE_ENGINE, is_sampled: ctx.sampled, ingested_at: ctx.ingestedAt,
    };
  });
}

function mapEvents(rows: GaReportRow[], ctx: Ctx): GaEventEvent[] {
  return rows.map((r) => {
    const [date, eventName, isKeyEvent, page, device, country, channel, source, medium] = r.dims;
    const m = r.metrics;
    return {
      workspace_id: ctx.workspaceId, property_id: ctx.propertyId, date: gaDate(date),
      event_name: eventName ?? '', page: page ?? '', device: device ?? '', country: toAlpha3(country ?? ''), channel: channel ?? '', source: source ?? '', medium: medium ?? '',
      event_count: Math.round(m[0] || 0), event_value: m[1] || 0, total_revenue: m[2] || 0,
      is_key_event: isKeyEvent === 'true' ? 1 : 0,
      source_engine: SOURCE_ENGINE, is_sampled: ctx.sampled, ingested_at: ctx.ingestedAt,
    };
  });
}

function mapBreakdown(rows: GaReportRow[], dimension: string, hasValue: boolean, ctx: Ctx): GaBreakdownEvent[] {
  return rows.map((r) => {
    const date = r.dims[0];
    const rawValue = hasValue ? (r.dims[1] ?? '') : '';
    const value = dimension === 'country' ? toAlpha3(rawValue) : rawValue;
    const m = r.metrics;
    return {
      workspace_id: ctx.workspaceId, property_id: ctx.propertyId, date: gaDate(date), dimension, value,
      sessions: Math.round(m[0] || 0), active_users: Math.round(m[1] || 0), new_users: Math.round(m[2] || 0),
      screen_page_views: Math.round(m[3] || 0), engaged_sessions: Math.round(m[4] || 0), user_engagement_duration: m[5] || 0,
      event_count: Math.round(m[6] || 0), key_events: m[7] || 0, total_revenue: m[8] || 0, purchase_revenue: m[9] || 0,
      source_engine: SOURCE_ENGINE, is_sampled: ctx.sampled, ingested_at: ctx.ingestedAt,
    };
  });
}

export interface GaSyncResult { trafficRows: number; eventsRows: number; breakdownRows: number; sampled: boolean }

/**
 * Fetch the cube + events + exact breakdowns for one property over [startDate,endDate], append them as
 * one new version and commit every day of the range. Daily re-sync, backfill chunk and retry are the
 * same call: re-running a range commits a newer version and the older one stops being read.
 */
export async function syncPropertyRange(
  admin: Db,
  params: { workspaceId: string; propertyId: string; startDate: string; endDate: string; connection?: GaConnection },
): Promise<GaSyncResult> {
  const { workspaceId, propertyId, startDate, endDate } = params;
  const connection = params.connection ?? (await getGaConnection(admin, workspaceId));
  if (!connection) throw new Error(`No active GA4 connection for workspace ${workspaceId}`);

  const rep = (dimensions: string[], metrics: string[], onPage?: Parameters<typeof runReport>[3]) =>
    runReport(admin, connection, { propertyId, startDate, endDate, dimensions, metrics }, onPage);

  const ingestedAt = toTbDateTime(new Date());
  // is_sampled is recorded PER PAGE (GA4 reports sampling per response): more accurate than one flag
  // for the whole day, and what lets the report stream.
  const ctxFor = (pageSampled: boolean): Ctx => ({ workspaceId, propertyId, ingestedAt, sampled: pageSampled ? 1 : 0 });
  const counter = new RowCounter();

  // The two wide cubes stream page-by-page (a big property exceeds GA4's 100k-row page).
  const traffic = await rep(TRAFFIC_DIMS, TRAFFIC_METRICS, async (rows, meta) => {
    const mapped = mapTraffic(rows, ctxFor(meta.sampled));
    await ingestForCommit('ga_traffic_daily', mapped);
    counter.add('ga_traffic_daily', mapped);
  });
  const events = await rep(EVENTS_DIMS, EVENTS_METRICS, async (rows, meta) => {
    const mapped = mapEvents(rows, ctxFor(meta.sampled));
    await ingestForCommit('ga_events_daily', mapped);
    counter.add('ga_events_daily', mapped);
  });

  // Breakdowns are single-dimension, but a multi-day range multiplies them by the number of days, so they
  // stream page-by-page like the cubes. That's what keeps peak memory flat as the backfill chunk grows.
  let breakdownRows = 0;
  let breakdownSampled = false;
  for (const b of BREAKDOWNS) {
    await rep(b.gaDim ? ['date', b.gaDim] : ['date'], TRAFFIC_METRICS, async (rows, meta) => {
      if (meta.sampled) breakdownSampled = true;
      const mapped: GaBreakdownEvent[] = mapBreakdown(rows, b.dimension, b.gaDim !== null, ctxFor(meta.sampled));
      await ingestForCommit('ga_breakdowns_daily', mapped);
      // The commit's row count feeds page_daily_copy's budget, which only rebuilds from page rows.
      counter.add('ga_breakdowns_daily', mapped, (r) => r.dimension === 'page');
      breakdownRows += mapped.length;
    });
  }

  // Everything landed: this version becomes the one readers see, for every day of the range.
  await commitSlices(buildCommitRows({
    workspaceId, sourceKey: propertyId, version: ingestedAt, startDate, endDate,
    datasources: ['ga_traffic_daily', 'ga_events_daily', 'ga_breakdowns_daily'], counter,
  }));

  return {
    trafficRows: traffic.rowCount,
    eventsRows: events.rowCount,
    breakdownRows,
    sampled: traffic.sampled || events.sampled || breakdownSampled,
  };
}
