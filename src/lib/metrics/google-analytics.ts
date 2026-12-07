import { z } from 'zod';
import { queryPipe } from '@/lib/tinybird/query';
import { OpError } from '@/lib/ops/types';
import { resolveGa4Property } from '@/lib/metrics/identifiers';
import { pipeDateParams, resolvePeriod, shapeForModel, type MetricInput, type Row } from '@/lib/insight';
import { defineSource } from './source';

/** The breakdowns GA4 data is stored under (ga_breakdowns_daily.dimension). Anything else reads nothing. */
const GA4_DIMENSIONS = ['channel', 'source', 'medium', 'page', 'country', 'device'] as const;
const GA4_METRICS = ['sessions', 'users', 'views', 'conversions', 'revenue'] as const;

/** READ: GA4 web analytics (sessions/users/views/conversions/revenue) via Tinybird. */
/** Daily figures that add up across days. Users do not (one person on two days is one user), so a rolled-up trend leaves them out. */
const SERIES_METRICS: MetricInput[] = ['sessions', 'views', 'conversions', 'revenue'];

export const googleAnalytics = defineSource({
  name: 'google_analytics',
  title: 'Google Analytics',
  access: 'analytics',
  connection: 'google_analytics',
  description:
    'GA4 web analytics (sessions, users, views, conversions, revenue) for the connected property. ' +
    'kpis are the property totals; a breakdown is a ranked list that says whether it is complete.',
  views: {
    kpis: 'headline totals, with the previous period of equal length',
    timeseries: 'daily totals for trends',
    breakdown: 'one dimension ranked by a metric, each row with its percent change vs the previous period',
  },
  input: {
    dimension: z.enum(GA4_DIMENSIONS).optional().describe('For breakdown (default channel)'),
    sort_by: z.enum(GA4_METRICS).optional().describe('For breakdown: rank rows by this (default sessions)'),
    limit: z.number().int().min(1).max(5000).optional().describe('For breakdown: rows to read (default 100)'),
  },
  run: async (view, input, ctx) => {
    const propertyId = await resolveGa4Property(ctx.workspaceId);
    if (!propertyId) throw new OpError('needs_connection', 'No Google Analytics (GA4) property is connected for this workspace.', undefined, 'Connect Google Analytics in Settings > Integrations.');

    // kpis and breakdown compare against the preceding window and REQUIRE its dates; sending only
    // date_from/date_to made both fail (caught by tools/__tests__/pipe-contract.test.ts).
    const period = resolvePeriod({ date_from: input.date_from, date_to: input.date_to });
    const params: Record<string, string | number> = {
      workspace_id: ctx.workspaceId,
      property_id: propertyId,
      ...pipeDateParams(period),
    };
    const meta = { property_id: propertyId, period: { from: period.from, to: period.to, compared_with: `${period.prevFrom} to ${period.prevTo}` } };

    if (view === 'breakdown') {
      const limit = input.limit ?? 100;
      const dimension = input.dimension ?? 'channel';
      const raw = await queryPipe<Row>('ga_dimension_breakdown', {
        ...params, dimension, sort_metric: input.sort_by ?? 'sessions', limit,
      });
      const total = Number(raw[0]?.total_rows ?? raw.length) || raw.length;
      // The pipe's `_change` columns are percentages; named as such so they are not read as counts.
      const rows = raw.map(({ dim, total_rows, ...r }) => {
        const out: Row = { [dimension]: dim };
        for (const [k, v] of Object.entries(r)) out[k.endsWith('_change') ? k.replace(/_change$/, '_pct') : k] = v;
        return out;
      });
      return shapeForModel(
        {
          rows,
          meta: { ...meta, dimension, coverage: { rows_read: rows.length, total, complete: rows.length >= total } },
          note: 'Rows are ranked; `_pct` is percent change vs the previous period. For property totals use view kpis, not a sum of rows.',
        },
        { maxRows: 50, totalRows: total },
      );
    }

    if (view === 'timeseries') {
      params.granularity = 'day';
      delete params.prev_date_from;
      delete params.prev_date_to;
      const rows = await queryPipe<Row>('ga_timeseries_totals', params);
      return shapeForModel({ rows, meta, metrics: SERIES_METRICS }, { maxRows: 95, series: { key: 'bucket', metrics: SERIES_METRICS } });
    }
    const rows = await queryPipe('ga_kpis_totals', params);
    return { ...meta, rows };
  },
});
