/**
 * Analytics as operations: one per metrics source, so one variant of query_metrics and one REST
 * route each. A call names the views it needs and gets them together ("how is my AI visibility, and
 * why" is one call with three views, not 4 to 11 single-metric calls); views run in parallel, and one
 * that fails is reported beside the ones that answered.
 */
import { z } from 'zod';
import { defineOp } from './define';
import { OpError, type OpDef } from './types';
import type { MetricSource } from '@/lib/metrics/source';
import { aiVisibility } from '@/lib/metrics/ai-visibility';
import { searchConsole } from '@/lib/metrics/search-console';
import { googleAnalytics } from '@/lib/metrics/google-analytics';
import { bing } from '@/lib/metrics/bing';
import { aiTraffic } from '@/lib/metrics/ai-traffic';
import { shopping } from '@/lib/metrics/shopping';
import { log } from '@/lib/log';

const MAX_VIEWS = 6;

const DATES = {
  date_from: z.string().optional().describe('Start date YYYY-MM-DD (defaults to 30 days ago)'),
  date_to: z.string().optional().describe('End date YYYY-MM-DD (defaults to today)'),
};

/** A failure that is ours (Tinybird, Postgres) as an outage the caller can retry, never its raw body. */
function asOutage(source: MetricSource, view: string, e: unknown): OpError {
  if (e instanceof OpError) return e;
  void log.error(`${source.name}.${view} failed`, (e as Error)?.message);
  return new OpError('unavailable', `${source.title} data (${view}) could not be read right now.`, undefined, 'Retry shortly.');
}

function metricsOp(source: MetricSource): OpDef {
  const keys = Object.keys(source.views) as [string, ...string[]];
  return defineOp({
    name: `${source.name}_metrics`,
    title: source.title,
    risk: 'read',
    access: source.access,
    ...(source.connection ? { connection: source.connection } : {}),
    description: `${source.description} Views: ${keys.map((k) => `${k} (${source.views[k]})`).join('; ')}.`,
    input: z.object({
      views: z.array(z.enum(keys)).min(1).max(MAX_VIEWS).describe('The views the answer needs, together.'),
      ...DATES,
      ...source.input,
    }),
    execute: async ({ views, ...input }, ctx) => {
      const unique = [...new Set(views as string[])];
      const settled = await Promise.allSettled(unique.map((v) => source.run(v, input, { workspaceId: ctx.workspaceId })));
      if (unique.length === 1) {
        const [only] = settled;
        if (only.status === 'rejected') throw asOutage(source, unique[0], only.reason);
        return only.value;
      }
      if (settled.every((r) => r.status === 'rejected')) throw asOutage(source, unique[0], (settled[0] as PromiseRejectedResult).reason);
      const byView = Object.fromEntries(unique.map((v, i) => {
        const r = settled[i];
        if (r.status === 'fulfilled') return [v, r.value];
        const err = asOutage(source, v, r.reason);
        return [v, { error: err.fix ? `${err.message} ${err.fix}` : err.message, code: err.code }];
      })) as Record<string, Record<string, unknown>>;
      // The whole-period totals are the same for every view of a source: sent once, not once per view.
      const summaries = Object.values(byView).filter((v) => v.summary).map((v) => JSON.stringify(v.summary));
      if (summaries.length > 1 && summaries.every((x) => x === summaries[0])) {
        const summary = Object.values(byView).find((v) => v.summary)!.summary;
        for (const v of Object.values(byView)) delete v.summary;
        return { summary, views: byView };
      }
      return { views: byView };
    },
  });
}

export const aiVisibilityMetricsOp = metricsOp(aiVisibility);
export const searchConsoleMetricsOp = metricsOp(searchConsole);
export const googleAnalyticsMetricsOp = metricsOp(googleAnalytics);
export const bingMetricsOp = metricsOp(bing);
export const aiTrafficMetricsOp = metricsOp(aiTraffic);
export const shoppingMetricsOp = metricsOp(shopping);

/** Every metrics operation offered to models. */
export const METRIC_SOURCES: Array<{ value: string; op: OpDef; describe: string }> = [
  { value: 'ai_visibility', op: aiVisibilityMetricsOp, describe: 'How the brand shows up in AI answers: visibility, share of voice, rankings, citations, sentiment, perception, what changed.' },
  { value: 'search_console', op: searchConsoleMetricsOp, describe: 'Google Search Console: pages, queries, trends, countries, devices.' },
  { value: 'google_analytics', op: googleAnalyticsMetricsOp, describe: 'GA4: sessions, users, views, conversions, revenue, by channel, source, page and more.' },
  { value: 'bing', op: bingMetricsOp, describe: 'Bing Webmaster Tools: clicks, impressions, queries and pages (the index behind ChatGPT and Copilot web lookups).' },
  { value: 'shopping', op: shoppingMetricsOp, describe: 'AI shopping answers: product visibility, win rate, positions, merchants.' },
  { value: 'ai_traffic', op: aiTrafficMetricsOp, describe: 'AI crawlers and AI-referred visits to the site: platforms, pages, why bots came.' },
];
