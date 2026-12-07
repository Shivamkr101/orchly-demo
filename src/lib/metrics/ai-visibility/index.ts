import { z } from 'zod';
import { queryPipe } from '@/lib/tinybird/query';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { OpError } from '@/lib/ops/types';
import { resolveOwnBrandId } from '@/lib/metrics/identifiers';
import { getBrandRankings } from '@/lib/ai-visibility/brand-rankings';
import { defineSource } from '../source';
import { diffRows, resolvePeriod, shapeForModel, summarizeVs, topMovers, withDeltas, type Row } from '@/lib/insight';
import { METRICS, METRIC_KEYS, MAX_BREAKDOWN_ROWS, RAW_METRICS, type MetricKey } from './catalog';
import { clip, groupCount, withLabels } from './labels';
import { buildChanges, periodTotals } from './changes';
import { buildPerception } from './perception';

/** The brand's AI visibility: how it appears, is cited, and is described in AI answers, via Tinybird. */
export const aiVisibility = defineSource({
  name: 'ai_visibility',
  title: 'AI visibility',
  access: 'ai_visibility',
  description:
    'How the brand appears, is cited and is described in AI answers (ChatGPT, Perplexity, Gemini...). ' +
    'For WHY something moved, start with view changes: prompts gained or lost, competitors that took share, cited domains that appeared or disappeared. ' +
    'avg_rank improves as it falls. Sentiment is one 0-100 score (50 neutral). ' +
    'perception_attributes, perception_objections and fact_check come from weekly brand-focused prompts; platform, topic and limit do not apply to them.',
  views: Object.fromEntries(METRIC_KEYS.map((k) => [k, METRICS[k].about])) as Record<MetricKey, string>,
  input: {
    platform: z.string().optional().describe('Limit to one AI platform (e.g. chatgpt, perplexity, gemini). Omit for all platforms.'),
    topic_id: z.string().optional().describe('Limit to one tracked topic. Omit for all topics.'),
    dimension: z.enum(['topic', 'platform', 'prompt']).optional().describe('For rankings: rank brands per topic (default), platform or prompt.'),
    limit: z.number().int().min(1).max(MAX_BREAKDOWN_ROWS).optional().describe('Breakdown rows to read. Rows past what a reply holds are saved for get_results.'),
  },
  run: async (view, input, ctx) => {
    const spec = METRICS[view as MetricKey];
    const period = resolvePeriod({ date_from: input.date_from, date_to: input.date_to });

    let brandId: string | null = null;
    if (spec.needsBrand) {
      brandId = await resolveOwnBrandId(ctx.workspaceId);
      if (!brandId) throw new OpError('not_found', 'No brand is configured for AI visibility in this workspace.', undefined, 'Set the brand in Brand Brain first.');
    }

    {
      if (view === 'perception_attributes' || view === 'perception_objections' || view === 'fact_check') {
        return await buildPerception(ctx.workspaceId, view, period);
      }

      if (view === 'changes') {
        return await buildChanges(ctx.workspaceId, brandId as string, period, {
          platform: input.platform, topic_id: input.topic_id,
        });
      }

      if (view === 'rankings') {
        const rankings = await getBrandRankings({
          admin: getSupabaseAdmin(), workspaceId: ctx.workspaceId, dimension: input.dimension ?? 'topic',
          startDate: period.from, endDate: period.to, platform: input.platform ?? null, topicId: input.topic_id ?? null,
        });
        return { view, period: { from: period.from, to: period.to, compared_with: `${period.prevFrom} to ${period.prevTo}` }, ...rankings };
      }

      const pipe = spec.pipe;
      if (pipe === '(composed)') throw new Error(`ai-visibility view ${view} has no endpoint of its own`);

      // The whole period's totals ride along with every breakdown, from one database query.
      const totalsBrand = brandId ?? (await resolveOwnBrandId(ctx.workspaceId));
      const totalsP = periodTotals(ctx.workspaceId, totalsBrand, period, { platform: input.platform, topic_id: input.topic_id });

      // Breakdowns are ranked lists; the agent may ask for more of one when the answer needs the tail.
      const limit = spec.limit && !RAW_METRICS.has(view) ? Math.min(input.limit ?? spec.limit, MAX_BREAKDOWN_ROWS) : spec.limit;

      const params: Record<string, string | number> = {
        workspace_id: ctx.workspaceId,
        // A wide-window metric reads BOTH periods in one query and is split by bucket below.
        date_from: spec.wideWindow ? period.prevFrom : period.from,
        date_to: period.to,
      };
      // The pipes that compute their own `_prev` twins only do so when handed the window. This was
      // the whole gap: the columns existed, the parameter was never sent, so they always read 0.
      if (spec.prev) {
        params.prev_date_from = period.prevFrom;
        params.prev_date_to = period.prevTo;
      }
      if (brandId) params.brand_id = brandId;
      if (limit) params.limit = limit;
      // Optional filters are omitted rather than passed empty: a blank value would be sent as a real
      // filter and match nothing.
      if (input.platform) params.platform = input.platform;
      if (input.topic_id) params.topic_id = input.topic_id;

      const [raw, totals] = await Promise.all([queryPipe<Row>(pipe, params), totalsP]);

      const meta: Row = {
        view,
        brand_id: brandId,
        period: {
          from: period.from, to: period.to,
          compared_with: `${period.prevFrom} to ${period.prevTo}`, days: period.days,
        },
      };

      // Time series: split the widened window into the two periods
      if (spec.wideWindow) {
        const bucketOf = (r: Row) => String(r[spec.key as string] ?? '').slice(0, 10);
        const current = raw.filter((r) => bucketOf(r) >= period.from);
        const previous = raw.filter((r) => bucketOf(r) < period.from);
        return shapeForModel(
          {
            rows: current,
            summary: totals ?? undefined,
            meta: { ...meta, series_totals: summarizeVs(current, previous, { metrics: spec.metrics ?? [] }) },
            note:
              'summary is the whole period from the database. series_totals adds up this series for the window and the one before. ' +
              '`rows` are the current window only, one per day.',
          },
          { maxRows: spec.maxRows, series: { key: spec.key as string, metrics: spec.metrics } },
        );
      }

      // Raw event lists: a sample of recent events; the exact counts are in summary
      if (RAW_METRICS.has(view)) {
        const isCitations = view === 'citations';
        const rows = raw.map((r) => ({ ...r, ...(isCitations ? {} : { context: clip(r.context) }) }));
        const capped = raw.length >= (spec.limit ?? 0);
        return shapeForModel(
            {
              rows,
              summary: totals ?? undefined,
              meta: {
                ...meta,
                sample: {
                  events_read: raw.length,
                  complete: !capped,
                  ...(isCitations
                    ? { top_domains: groupCount(raw, 'source_domain'), by_source_type: groupCount(raw, 'source_type', 10) }
                    : { top_brands: groupCount(raw, 'brand_name'), by_sentiment: groupCount(raw, 'sentiment_label', 5) }),
                },
              },
              note: capped
                ? `summary holds the exact totals for the period. \`sample\` and \`rows\` cover only ${spec.limit} events, so do not quote their counts as totals; for exact rankings use ${isCitations ? 'cited_domains or cited_pages' : 'leaderboard'}.`
                : 'summary holds the exact totals for the period; `sample` covers every event in it.',
            },
            { maxRows: spec.maxRows, totalRows: raw.length },
          );
      }

      // Breakdowns: per-row change, movers, and whether the list is complete
      let rows: Row[] = raw;

      if (spec.prevQuery && spec.key) {
        const prevParams = { ...params, date_from: period.prevFrom, date_to: period.prevTo };
        const prevRaw = await queryPipe<Row>(pipe, prevParams);
        const diff = diffRows(raw, prevRaw, { key: spec.key, metrics: spec.metrics ?? [], limit: 8 });
        rows = diff.rows;
        meta.appeared = diff.appeared;
        meta.disappeared = diff.disappeared;
      } else if (spec.metrics?.length) {
        rows = withDeltas(raw, { key: spec.key, metrics: spec.metrics });
      }

      rows = await withLabels(ctx.workspaceId, spec, rows);

      const movers = spec.moverMetric
        ? topMovers(rows, {
            key: spec.label?.as ?? spec.key ?? 'id',
            metric: spec.moverMetric,
            lowerIsBetter: spec.moverLowerIsBetter,
            limit: 5,
          })
        : undefined;

      const complete = !limit || raw.length < limit;
      // Named apart from `rows` so it is never mistaken for the data (a chart once read breakdown.rows).
      meta.coverage = {
        rows_read: raw.length,
        complete,
        ...(complete ? {} : { more: `This is the top ${raw.length}; more exist. Ask again with a higher limit (up to ${MAX_BREAKDOWN_ROWS}) if the answer needs them.` }),
      };

      // Only the pipes with a real comparison window carry per-row movement.
      const hasComparison = Boolean(spec.prev || spec.prevQuery);

      return shapeForModel(
        {
          rows,
          summary: totals ?? undefined,
          movers,
          meta,
          note:
            'summary is the whole period from the database; the rows are a breakdown and will not add up to it. ' +
            (hasComparison
              ? 'Per-row _change and _pct compare against the immediately preceding window of equal length. Quote them; do not recompute.'
              : 'This breakdown has no comparison window, so per-row _prev / _change are null. For movement, use view changes.'),
        },
        { maxRows: spec.maxRows, totalRows: raw.length },
      );
    }
  },
});
