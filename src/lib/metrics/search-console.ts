import { z } from 'zod';
import { queryPipe } from '@/lib/tinybird/query';
import { OpError } from '@/lib/ops/types';
import { resolveGscSite } from '@/lib/metrics/identifiers';
import { pipeDateParams, resolvePeriod, shapeForModel, summarizeVs, withDeltas, type MetricInput, type Row } from '@/lib/insight';
import { defineSource } from './source';

/**
 * The dimension pipe is the only GSC breakdown that carries movement. gsc_page_metrics and
 * gsc_query_metrics return this period alone, so the agent could say a page had 400 clicks but never
 * that it had 900 last month, the part anybody asks about. gsc_dimension groups by query|page|
 * country|device and emits *_change for both windows in one scan, so every breakdown routes through it.
 */
const DIMENSION: Record<string, 'page' | 'query' | 'country' | 'device'> = {
  pages: 'page',
  queries: 'query',
  countries: 'country',
  devices: 'device',
};

/**
 * The pipe returns each row's previous-period sums; withDeltas turns them into the absolute
 * `_change` and the percent `_pct`, with one name for each so neither is mistaken for the other.
 */
const METRICS: MetricInput[] = [
  'clicks',
  'impressions',
  { field: 'ctr', agg: 'avg', weightField: 'impressions' },
  { field: 'position', agg: 'avg', weightField: 'impressions', lowerIsBetter: true },
];

/** Google Search Console organic data (clicks/impressions/ctr/position) via Tinybird. */
export const searchConsole = defineSource({
  name: 'search_console',
  title: 'Search Console',
  access: 'organic',
  connection: 'google_search_console',
  description:
    'Google Search Console clicks, impressions, CTR and position for the connected site, each row with `_change` and `_pct` vs the previous window. ' +
    'For what dropped or grew use trend=declining or growing (ranked by absolute change; declining includes pages that lost all traffic). ' +
    'position improves as it falls. Filter in the call: page-2 opportunities = view queries, min_position 11, max_position 20, sort_by impressions.',
  views: {
    pages: 'top pages, with change',
    queries: 'top search queries, with change',
    timeseries: 'daily site totals for trends',
    countries: 'performance by country, for international opportunities',
    devices: 'performance by device',
  },
  input: {
    limit: z.number().int().min(1).max(5000).optional().describe('Rows to read for pages, queries, countries, devices (default 100). More than fit in a reply are saved for get_results.'),
    trend: z
      .enum(['top', 'growing', 'declining'])
      .optional()
      .describe('Order rows by size (top, default), biggest risers, or biggest fallers. Use declining to find what broke.'),
    sort_by: z.enum(['clicks', 'impressions']).optional().describe('What "size" means for top/growing/declining (default clicks; countries default impressions)'),
    /*
     * Filters applied in the query, before the limit. Without them "page-2 queries with impressions
     * but few clicks" meant reading the top rows by clicks, where such queries never appear, and the
     * model spent a minute hunting through other data for them.
     */
    min_position: z.number().optional().describe('Average position at least this (e.g. 11 for page 2 and beyond)'),
    max_position: z.number().optional().describe('Average position at most this (e.g. 20 for page 2)'),
    min_impressions: z.number().int().optional().describe('At least this many impressions'),
    max_ctr: z.number().optional().describe('CTR at most this, as a fraction (0.01 = 1%)'),
    contains: z.string().optional().describe('Only queries (or pages) containing this text'),
    keyword_type: z.enum(['any', 'question', 'long_tail', 'short_tail', 'comparison', 'commercial']).optional().describe('queries only: a kind of query (default any)'),
  },
  run: async (view, rawInput, ctx) => {
    /*
     * Some models (the GPT-5 family) fill in every optional field, with values meant as "no filter":
     * max_position 0, max_ctr 0, contains "", an arbitrary keyword_type. Taken literally those return
     * nothing. A filter that cannot narrow anything, or that excludes everything, is read as absent.
     */
    const input = {
      ...rawInput,
      min_position: rawInput.min_position != null && rawInput.min_position > 1 ? rawInput.min_position : undefined,
      max_position: rawInput.max_position != null && rawInput.max_position > 0 && rawInput.max_position < 100 ? rawInput.max_position : undefined,
      min_impressions: rawInput.min_impressions != null && rawInput.min_impressions > 0 ? rawInput.min_impressions : undefined,
      max_ctr: rawInput.max_ctr != null && rawInput.max_ctr > 0 && rawInput.max_ctr < 1 ? rawInput.max_ctr : undefined,
      contains: rawInput.contains?.trim() || undefined,
      keyword_type: rawInput.keyword_type === 'any' ? undefined : rawInput.keyword_type,
    };
    const siteUrl = await resolveGscSite(ctx.workspaceId);
    if (!siteUrl) throw new OpError('needs_connection', 'No Google Search Console site is connected for this workspace.', undefined, 'Connect Search Console in Settings > Integrations.');

    const period = resolvePeriod({ date_from: input.date_from, date_to: input.date_to });
    const dates = pipeDateParams(period);
    const meta: Row = {
      site_url: siteUrl,
      view,
      period: {
        from: period.from, to: period.to,
        compared_with: `${period.prevFrom} to ${period.prevTo}`, days: period.days,
      },
    };

    // Daily site totals: one query spanning both windows, split here
    if (view === 'timeseries') {
      const raw = await queryPipe<Row>('gsc_timeseries_totals', {
        workspace_id: ctx.workspaceId,
        site_url: siteUrl,
        // Widened to cover the comparison window too, so the trend is comparable without a second call.
        date_from: period.prevFrom,
        date_to: period.to,
        granularity: 'day',
      });
      const dayOf = (r: Row) => String(r.bucket ?? r.date ?? '').slice(0, 10);
      const current = raw.filter((r) => dayOf(r) >= period.from);
      const previous = raw.filter((r) => dayOf(r) < period.from);
      return shapeForModel(
        {
          rows: current,
          summary: summarizeVs(current, previous, { metrics: METRICS }),
          meta,
          note: 'summary compares this window against the immediately preceding one of equal length. `rows` are the current window only.',
        },
        { maxRows: 95, series: { key: 'bucket', metrics: METRICS } },
      );
    }

    const dimension = DIMENSION[view];
    const raw = await queryPipe<Row>('gsc_dimension', {
      workspace_id: ctx.workspaceId,
      site_url: siteUrl,
      ...dates,
      dimension,
      // Impressions best reveals reach for country opportunities; clicks is the outcome everywhere else.
      sort_metric: input.sort_by ?? (view === 'countries' ? 'impressions' : 'clicks'),
      /*
       * Growing and declining rank by ABSOLUTE change, so a page that lost 400 clicks outranks one
       * that went from 1 click to 0. Declining also includes rows that had traffic last period and
       * none now: they are absent from this period's data entirely, and are often the whole answer
       * to "what dropped" (one sample: 278 such pages across workspaces, 1,154 clicks).
       */
      ...(input.trend && input.trend !== 'top' ? { trend: input.trend, sort_abs: 1 } : {}),
      ...(input.trend === 'declining' ? { include_lost: 1 } : {}),
      ...(input.min_position != null ? { min_position: input.min_position } : {}),
      ...(input.max_position != null ? { max_position: input.max_position } : {}),
      ...(input.min_impressions != null ? { min_impressions: input.min_impressions } : {}),
      ...(input.max_ctr != null ? { max_ctr: input.max_ctr } : {}),
      ...(input.contains ? { [view === 'pages' ? 'page_contains' : 'query_contains']: input.contains } : {}),
      ...(input.keyword_type && view === 'queries' ? { keyword_type: input.keyword_type } : {}),
      limit: input.limit ?? 100,
    });

    // The pipe returns the previous period's own sums; the changes are worked out from those below.
    const renamed = raw.map((r) => ({
      [dimension]: r.dim,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
      clicks_prev: r.clicks_prev,
      impressions_prev: r.impressions_prev,
      ctr_prev: r.ctr_prev,
      // A zero previous position means the row did not rank at all last period, not position 0.
      position_prev: Number(r.position_prev) > 0 ? r.position_prev : null,
    }));

    // total_rows is the count of distinct groups BEFORE the pipe's LIMIT, which is the only honest
    // denominator for the truncation note.
    const totalGroups = Number(raw[0]?.total_rows ?? renamed.length) || renamed.length;

    /*
     * Site-wide totals, not totals of the shown rows.
     *
     * A model that adds up a top-100 page list and calls it site traffic is wrong by however much
     * the long tail is worth, and nothing in the payload would say so. gsc_kpis_totals reads the
     * GSC-accurate daily totals table for both windows in one query.
     */
    const kpis = await queryPipe<Row>('gsc_kpis_totals', {
      workspace_id: ctx.workspaceId,
      site_url: siteUrl,
      ...dates,
    });
    const cur = kpis.find((r) => r.period === 'current');
    const prev = kpis.find((r) => r.period === 'previous');

    const rows = withDeltas(renamed, { key: dimension, metrics: METRICS });
    const summary = summarizeVs(cur ? [cur] : [], prev ? [prev] : [], { metrics: METRICS });

    return shapeForModel(
      {
        rows,
        summary: {
          ...summary,
          scope: 'whole site (not just the rows shown)',
          [`${dimension}s_returned`]: rows.length,
          lower_is_better: ['position'],
        },
        moversBy: { key: dimension, metric: 'clicks', limit: 5 },
        meta,
        note:
          'Per-row `_change` is the absolute difference against the previous window and `_pct` the percent. ' +
          'summary is site-wide from the GSC totals table, so it will not equal the sum of the rows shown. ' +
          'movers are ranked over the rows read only; for what dropped across the whole site use trend=declining, ' +
          'which also lists pages or queries that lost all their traffic. position falls when a page improves.',
      },
      // Every row read is kept (saved for get_results when it is more than a reply holds).
      { maxRows: 50, totalRows: totalGroups },
    );
  },
});
