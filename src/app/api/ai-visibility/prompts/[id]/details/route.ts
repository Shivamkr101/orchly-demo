/**
 * The prompt drawer's Visibility tab. The daily rollups have no prompt_id dimension, so this reads
 * raw-event pipes scoped to one prompt: prompt_brand_daily (mentions, sentiment and rank sums per
 * day, platform and brand) and prompt_exec_daily (the execution denominators). Only tracked brands
 * are surfaced, matching the leaderboard. The prompt row pins the workspace.
 */

import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { trackedBrandsOf, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

const num = (v: unknown): number => (v == null ? 0 : Number(v));
const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

interface BrandRow {
  brand_id: string;
  name: string;
  domain: string | null;
  kind: 'own' | 'competitor' | 'discovered';
  isPrimary: boolean;
}

type Numeric = number | string | null;

/** prompt_brand_daily: one brand's mentions on one day and platform. */
interface MentionRow {
  day: string; platform: string; brand_id: string; mentions: Numeric; exec_with_brand: Numeric;
  sum_sentiment: Numeric; cnt_sentiment: Numeric; sum_rank: Numeric; cnt_rank: Numeric;
}
interface ExecDailyRow { day: string; platform: string; total_executions: Numeric }
interface CitationDailyRow { day: string; brand_id: string; cited_execs: Numeric }

interface PlatformMetric {
  totalExecutions: number; mentionCount: number; avgVisibilityScore: number;
  avgRank: number | null; avgSentiment: number | null;
}

/** A brand's running mention aggregate, kept per day, per platform and overall. */
interface Agg { exec: number; mentions: number; sumS: number; cntS: number; sumR: number; cntR: number }
const newAgg = (): Agg => ({ exec: 0, mentions: 0, sumS: 0, cntS: 0, sumR: 0, cntR: 0 });
const addRow = (a: Agg, r: MentionRow) => {
  a.exec += num(r.exec_with_brand);
  a.mentions += num(r.mentions);
  a.sumS += num(r.sum_sentiment); a.cntS += num(r.cnt_sentiment);
  a.sumR += num(r.sum_rank); a.cntR += num(r.cnt_rank);
};
const avgS = (a: Agg) => (a.cntS > 0 ? round1(a.sumS / a.cntS) : null);
const avgR = (a: Agg) => (a.cntR > 0 ? round2(a.sumR / a.cntR) : null);

export const GET = route({
  row: { table: 'ai_prompts' },
  params: z.object({ id: z.string() }),
  query: z.object({
    start_date: z.string({ required_error: 'start_date and end_date are required' }).transform((d) => d.slice(0, 10)),
    end_date: z.string({ required_error: 'start_date and end_date are required' }).transform((d) => d.slice(0, 10)),
    model: z.string().optional(),
    brand_name: z.string().optional(),
    brand_domain: z.string().optional(),
  }),
  cache: true,
}, async ({ params: { id: promptId }, query, db, ws, workspaceId, time }) => {
  const { start_date: dateFrom, end_date: dateTo, model, brand_name: brandName, brand_domain: brandDomain } = query;

  const brandsById = new Map<string, BrandRow>();
  let ownBrand: BrandRow | null = null;
  const competitorBrands: BrandRow[] = [];
  for (const b of trackedBrandsOf(ws)) {
    const row: BrandRow = {
      brand_id: b.id, name: b.canonical_name ?? '', domain: b.primary_domain ?? null,
      kind: b.kind as BrandRow['kind'], isPrimary: b.kind === 'own',
    };
    brandsById.set(b.id, row);
    if (row.kind === 'own') ownBrand = row;
    else if (row.kind === 'competitor') competitorBrands.push(row);
  }

  // The KPI and platform metrics follow the brand filter, else the own brand.
  let targetBrand: BrandRow | null = ownBrand;
  if (brandDomain || brandName) {
    const wantDomain = normalizeDomain(brandDomain || '');
    const wantName = (brandName || '').trim().toLowerCase();
    targetBrand = [...brandsById.values()].find((b) =>
      (wantDomain && b.domain && normalizeDomain(b.domain) === wantDomain) ||
      (wantName && b.name.toLowerCase() === wantName)
    ) || ownBrand;
  }

  const cp: Record<string, string> = { workspace_id: workspaceId, prompt_id: promptId, date_from: dateFrom, date_to: dateTo };
  if (filterValue(model)) cp.platform = model!;


  const [{ data: prompt }, metrics] = await Promise.all([
    time('prompt', async () => db.from('ai_prompts').select('*, ai_topics(workspace_id, name)').eq('id', promptId).eq('workspace_id', workspaceId).maybeSingle()),
    time('view', withViewCache({
      workspaceId,
      domain: 'visibility',
      view: 'ai-prompt-details:v3',
      params: { ...cp, workspace_id: undefined, target: targetBrand?.brand_id ?? null, brands: [...brandsById.values()].map((b) => `${b.brand_id}:${b.name}:${b.domain ?? ''}:${b.kind}`) },
      ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
      isEmpty: (v) => !v.overallMetrics.totalExecutions,
      compute: () => computeMetrics(cp, brandsById, ownBrand, competitorBrands, targetBrand),
    })),
  ]);
  if (!prompt) throw new RouteError(404, 'Prompt not found');
  return { prompt: { ...prompt, topic_name: prompt.ai_topics?.name || 'Unknown Topic' }, ...metrics };
});

async function computeMetrics(
  cp: Record<string, string>,
  brandsById: Map<string, BrandRow>,
  ownBrand: BrandRow | null,
  competitorBrands: BrandRow[],
  targetBrand: BrandRow | null,
) {
    const [mentionRows, execRows, citationDailyRows] = await Promise.all([
      queryPipe<MentionRow>('prompt_brand_daily', cp),
      queryPipe<ExecDailyRow>('prompt_exec_daily', cp),
      queryPipe<CitationDailyRow>('prompt_brand_citations_daily', cp),
    ]);

    const dayTotals = new Map<string, number>();
    const platformTotals = new Map<string, number>();
    let grandTotal = 0;
    for (const r of execRows) {
      const day = String(r.day), plat = String(r.platform), t = num(r.total_executions);
      dayTotals.set(day, (dayTotals.get(day) || 0) + t);
      platformTotals.set(plat, (platformTotals.get(plat) || 0) + t);
      grandTotal += t;
    }

    interface BrandAcc { info: BrandRow; byDay: Map<string, Agg>; byPlatform: Map<string, Agg>; overall: Agg }
    const byBrand = new Map<string, BrandAcc>();
    // Share of voice counts EVERY brand the answers named, tracked or not (as the Overview does).
    const allMentionsByDay = new Map<string, number>();
    for (const r of mentionRows) {
      allMentionsByDay.set(String(r.day), (allMentionsByDay.get(String(r.day)) || 0) + num(r.mentions));
      const info = brandsById.get(String(r.brand_id));
      if (!info || (info.kind !== 'own' && info.kind !== 'competitor')) continue;
      let acc = byBrand.get(info.brand_id);
      if (!acc) { acc = { info, byDay: new Map(), byPlatform: new Map(), overall: newAgg() }; byBrand.set(info.brand_id, acc); }
      const day = String(r.day), plat = String(r.platform);
      if (!acc.byDay.has(day)) acc.byDay.set(day, newAgg());
      if (!acc.byPlatform.has(plat)) acc.byPlatform.set(plat, newAgg());
      addRow(acc.byDay.get(day)!, r);
      addRow(acc.byPlatform.get(plat)!, r);
      addRow(acc.overall, r);
    }

    // A point for every day that had executions, not only the days the brand appeared: the table
    // average must divide by all executions (a brand seen in 2 of 51 runs is 4%, not 20%).
    const allDays = [...dayTotals.keys()].sort((a, b) => a.localeCompare(b));
    const brandTimeSeries = [...byBrand.values()].map((acc) => {
      const data = allDays.map((day) => {
        const agg = acc.byDay.get(day) || newAgg();
        const total = dayTotals.get(day) || 0;
        return {
          date: day,
          brand_name: acc.info.name,
          brand_domain: acc.info.domain || '',
          visibility_score: total > 0 ? round1((agg.exec / total) * 100) : 0,
          sentiment: avgS(agg),
          sentiment_sum: agg.sumS,
          sentiment_count: agg.cntS,
          rank: avgR(agg),
          mentions: agg.exec,
          total_executions: total,
        };
      });
      return { brand_name: acc.info.name, brand_domain: acc.info.domain || '', data };
    });

    // Per tracked brand and day: executions citing it over that day's executions.
    const citedByBrandDay = new Map<string, Map<string, number>>();
    for (const r of citationDailyRows) {
      const bid = String(r.brand_id);
      const info = brandsById.get(bid);
      if (!info || (info.kind !== 'own' && info.kind !== 'competitor')) continue;
      if (!citedByBrandDay.has(bid)) citedByBrandDay.set(bid, new Map());
      citedByBrandDay.get(bid)!.set(String(r.day), num(r.cited_execs));
    }
    const citationShareSeries = [...citedByBrandDay.entries()].map(([bid, byDay]) => {
      const info = brandsById.get(bid)!;
      const data = allDays.map((day) => {
        const cited = byDay.get(day) || 0;
        const total = dayTotals.get(day) || 0;
        return { date: day, brand_name: info.name, brand_domain: info.domain || '', citation_share: total > 0 ? Math.round((cited / total) * 100) : 0, cited, total };
      });
      return { brand_name: info.name, brand_domain: info.domain || '', data };
    });

    const targetAcc = targetBrand ? byBrand.get(targetBrand.brand_id) : undefined;
    const executionsWithMentions = targetAcc ? targetAcc.overall.exec : 0;
    const overallMetrics = {
      totalExecutions: grandTotal,
      executionsWithMentions,
      mentionRate: grandTotal > 0 ? (executionsWithMentions / grandTotal) * 100 : 0,
      visibilityScore: grandTotal > 0 ? Math.round((executionsWithMentions / grandTotal) * 100) : 0,
      avgSentiment: targetAcc ? avgS(targetAcc.overall) : null,
      avgRank: targetAcc ? avgR(targetAcc.overall) : null,
      shareOfVoice: (() => {
        const all = [...allMentionsByDay.values()].reduce((a, b) => a + b, 0);
        return all > 0 && targetAcc ? round1((targetAcc.overall.mentions / all) * 100) : null;
      })(),
    };

    // The target brand's mentions against every brand's mentions, per day.
    const sovSeries = allDays.map((day) => ({
      date: day,
      brand_mentions: targetAcc?.byDay.get(day)?.mentions ?? 0,
      total_mentions: allMentionsByDay.get(day) || 0,
    }));

    const platformMetrics: Record<string, PlatformMetric> = {};
    for (const [plat, total] of platformTotals.entries()) {
      const agg = targetAcc?.byPlatform.get(plat);
      const mentionCount = agg ? agg.exec : 0;
      platformMetrics[plat] = {
        totalExecutions: total,
        mentionCount,
        avgVisibilityScore: total > 0 ? Math.round((mentionCount / total) * 100) : 0,
        avgRank: agg ? avgR(agg) : null,
        avgSentiment: agg ? avgS(agg) : null,
      };
    }

    const configuredBrands = {
      primary: ownBrand ? { brand_name: ownBrand.name, brand_domain: ownBrand.domain } : null,
      competitors: competitorBrands.map((c) => ({ brand_name: c.name, brand_domain: c.domain })),
    };

    return { overallMetrics, brandTimeSeries, citationShareSeries, sovSeries, configuredBrands, platformMetrics };
}
