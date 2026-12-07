import { z } from 'zod';
import { queryPipe } from '@/lib/tinybird/query';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { OpError } from '@/lib/ops/types';
import { resolveDateRange } from '@/lib/dates/range';
import { defineSource } from './source';
import { utcDay } from '@/lib/dates/utc';

/** The equal-length window immediately before [date_from, date_to], for the KPI pipe's deltas. */
function prevFrom(date_from: string, date_to: string): string {
  const DAY = 86_400_000;
  const from = new Date(`${date_from}T00:00:00Z`).getTime();
  const to = new Date(`${date_to}T00:00:00Z`).getTime();
  const lenDays = Math.round((to - from) / DAY) + 1; // inclusive
  return utcDay(from - DAY - (lenDays - 1) * DAY);
}

/**
 * Bing Webmaster Tools, as its own source rather than a flag on Search Console.
 *
 * It gets its own switch because it is a genuinely separate CONNECTION the user has to authorise,
 * exactly like Search Console. (Contrast sentiment or citations, which are slices of AI visibility
 * and therefore live behind that one switch.) The rule: a new toggle is earned by a new connection,
 * not by a new question.
 *
 * Worth reading for more than Bing's own traffic: Bing is what powers ChatGPT's and Copilot's web
 * lookups, so a query ranking well in Bing but absent from AI answers is a real, actionable signal.
 */
const METRICS = {
  kpis: { pipe: 'bing_kpis_totals', about: 'clicks, impressions, CTR and average position, with period-over-period change' },
  timeseries: { pipe: 'bing_timeseries_totals', about: 'those totals day by day, for trends' },
  queries: { pipe: 'bing_query_metrics', about: 'the search queries bringing you Bing traffic' },
  pages: { pipe: 'bing_page_metrics', about: 'the pages earning Bing traffic' },
} as const;

type MetricKey = keyof typeof METRICS;
const METRIC_KEYS = Object.keys(METRICS) as [MetricKey, ...MetricKey[]];

/** READ: organic performance from Bing Webmaster Tools. */
export const bing = defineSource({
  name: 'bing',
  title: 'Bing',
  access: 'bing',
  connection: 'bing_webmaster_tools',
  description:
    'Organic search performance from Bing Webmaster Tools: clicks, impressions, CTR, position, top queries and ' +
    'top pages. Useful on its own, and especially useful next to AI visibility, because Bing is the index behind ' +
    "ChatGPT's and Copilot's web lookups.",
  views: Object.fromEntries(METRIC_KEYS.map((k) => [k, METRICS[k].about])) as Record<MetricKey, string>,
  input: {
    search: z.string().optional().describe('Filter queries/pages containing this text.'),
  },
  run: async (view, input, ctx) => {
    // The configured site is required by every pipe: Bing data is per verified site, not per
    // workspace, so without it we would silently query nothing.
    const db = getSupabaseAdmin();
    const { data: cfg } = await db
      .from('bing_site_configs')
      .select('site_url')
      .eq('workspace_id', ctx.workspaceId)
      .limit(1)
      .maybeSingle();
    const siteUrl = (cfg as { site_url?: string } | null)?.site_url;
    if (!siteUrl) {
      throw new OpError('needs_connection', 'Bing Webmaster Tools is not connected, or no site has been chosen for this workspace.', undefined, 'Connect Bing in Settings > Integrations.');
    }

    const { date_from, date_to } = resolveDateRange(input.date_from, input.date_to);
    const params: Record<string, string | number> = {
      workspace_id: ctx.workspaceId,
      site_url: siteUrl,
      date_from,
      date_to,
    };
    // Only the KPI pipe compares against a prior window.
    if (view === 'kpis') params.prev_date_from = prevFrom(date_from, date_to);
    if (input.search) params.search = input.search;

    const rows = await queryPipe(METRICS[view].pipe, params);
    // queries and pages are the top 100 by clicks; say so, so they are never totalled as the site.
    const ranked = view === 'queries' || view === 'pages';
    return {
      view,
      site_url: siteUrl,
      rows,
      ...(ranked
        ? {
            note:
              rows.length >= 100
                ? 'These are the top 100 only; more exist. For site totals use view kpis, not a sum of rows.'
                : 'Every row for the period is shown. For site totals use view kpis.',
          }
        : {}),
    };
  },
});
