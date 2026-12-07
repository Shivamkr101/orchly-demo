import { z } from 'zod';
import { queryPipe } from '@/lib/tinybird/query';
import { pipeDateParams, resolvePeriod, shapeForModel, type Row } from '@/lib/insight';
import { defineSource } from './source';

/**
 * Every metric maps to a pipe and the parameters that pipe REQUIRES. The kpis and breakdown pipes
 * need the comparison window (prev_date_from, and prev_date_to for the dimension pipe) and fail
 * without it. __tests__/ai-traffic-contract.test.ts reads each pipe file and checks these params
 * cover its required ones, so the two cannot drift.
 */
const AI_TRAFFIC_PIPES = {
  kpis: 'ai_traffic_kpis',
  timeseries: 'ai_traffic_timeseries',
  breakdown: 'ai_traffic_dimension',
  platform_trend: 'ai_traffic_platform_timeseries',
  pages: 'ai_traffic_pages',
} as const;

export const aiTraffic = defineSource({
  name: 'ai_traffic',
  title: 'AI traffic',
  access: 'ai_traffic',
  description:
    'AI-referred website traffic: visits coming from AI engines (ChatGPT, Perplexity, Google AI Overviews, etc.). ' +
    'Bot visits are machines reading your content; human visits are people who clicked a link inside an AI answer, so never add the two together. ' +
    'Every figure leaves out spoofed bots (a request using a bot name like GPTBot from an address that vendor does not own); kpis reports how many as spoofed_visits.',
  views: {
    kpis: 'bot and human visit totals with change vs the previous period',
    timeseries: 'daily, both series',
    breakdown: 'rank one dimension, with change',
    platform_trend: 'daily per platform, to see which assistant is growing',
    pages: 'per page, split by why the visit happened: live AI answer, indexing, training, human click',
  },
  input: {
    dimension: z
      .enum(['platform', 'page', 'country', 'bot_type', 'status_code'])
      .optional()
      .describe("For breakdown. 'bot_type' says WHY a bot came (AI citation, AI indexing, AI training, search indexing), which is usually the most actionable. 'status_code' says what bots got back: read the bot column, and 4xx/5xx rows with their bot_pages count are pages AI cannot read."),
    platform: z.string().optional().describe('Limit to one AI platform, e.g. chatgpt (kpis, timeseries, breakdown, pages)'),
    limit: z.number().int().min(1).max(5000).optional().describe('For pages and breakdown: rows to read (default 500).'),
  },
  run: async (view, input, ctx) => {
    const period = resolvePeriod({ date_from: input.date_from, date_to: input.date_to });
    const dates = pipeDateParams(period);
    const base: Record<string, string | number> = {
      workspace_id: ctx.workspaceId,
      ...(input.platform ? { platform: input.platform } : {}),
    };
    const meta: Row = {
      view,
      period: { from: period.from, to: period.to, compared_with: `${period.prevFrom} to ${period.prevTo}`, days: period.days },
    };

    if (view === 'kpis') {
      const rows = await queryPipe<Row>(AI_TRAFFIC_PIPES.kpis, { ...base, ...dates });
      const current = rows.find((r) => r.period === 'current') ?? {};
      const previous = rows.find((r) => r.period === 'previous') ?? {};
      const summary: Row = {};
      for (const k of ['bot_visits', 'human_visits', 'total_visits', 'unique_pages', 'unique_visitors', 'spoofed_visits']) {
        const c = Number(current[k] ?? 0);
        const p = Number(previous[k] ?? 0);
        summary[k] = c;
        summary[`${k}_prev`] = p;
        summary[`${k}_change`] = c - p;
        summary[`${k}_pct`] = p ? Math.round(((c - p) / p) * 1000) / 10 : null;
      }
      return { ...meta, summary };
    }

    if (view === 'timeseries') {
      const rows = await queryPipe<Row>(AI_TRAFFIC_PIPES.timeseries, { ...base, date_from: dates.date_from, date_to: dates.date_to });
      return shapeForModel({ rows, meta, metrics: ['bot_visits', 'human_visits'] }, { maxRows: 95, series: { key: 'date', metrics: ['bot_visits', 'human_visits'] } });
    }

    if (view === 'platform_trend') {
      const rows = await queryPipe<Row>(AI_TRAFFIC_PIPES.platform_trend, {
        workspace_id: ctx.workspaceId, date_from: dates.date_from, date_to: dates.date_to,
      });
      return shapeForModel({ rows, meta }, { maxRows: 200 });
    }

    // Ranked lists: say how many rows exist in all (the pipes count them before their LIMIT), so a
    // top-100 list is never mistaken for every page.
    const ranked = (rows: Row[], extra: Row = {}) => {
      const total = Number(rows[0]?.total_rows ?? rows.length) || rows.length;
      return shapeForModel(
        {
          rows: rows.map(({ total_rows, ...r }) => r),
          meta: { ...meta, ...extra, coverage: { rows_read: rows.length, total, complete: rows.length >= total } },
          note: 'Rows are ranked. For totals use view kpis, not a sum of rows.',
        },
        { maxRows: 50, totalRows: total },
      );
    };

    if (view === 'pages') {
      const rows = await queryPipe<Row>(AI_TRAFFIC_PIPES.pages, { ...base, ...dates, limit: input.limit ?? 500 });
      return ranked(rows);
    }

    const rows = await queryPipe<Row>(AI_TRAFFIC_PIPES.breakdown, {
      ...base, ...dates, dimension: input.dimension ?? 'platform', limit: input.limit ?? 500,
    });
    return ranked(rows, { dimension: input.dimension ?? 'platform' });
  },
});
