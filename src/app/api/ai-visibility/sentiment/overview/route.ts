/**
 * Sentiment overview. One score: every brand mention in a tracked answer is labelled positive, neutral or negative, and
 * the score averages positive = 100, neutral = 50, negative = 0 (so 50 + (%positive - %negative) / 2).
 * summary + timeseries are for the selected brand (default own); brands covers own + competitors.
 * `answers` = answers mentioning the brand; positive/neutral/negative = mentions by label.
 * score is null when the brand has no mentions in the window.
 */

import type { PipeParams } from '@/lib/tinybird/query';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { queryPipe } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { route } from '@/lib/route';
import { filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

const num = (v: unknown) => (v == null ? 0 : Number(v));

interface SentimentCounts { answers: number; positive: number; neutral: number; negative: number; score: number | null }

type Numeric = number | string | null;

/** sentiment_summary, sentiment_timeseries and sentiment_brand_breakdown rows share these counts. */
interface SentimentRow {
  answers?: Numeric; positive?: Numeric; neutral?: Numeric; negative?: Numeric; avg_sentiment?: Numeric;
  date?: string; brand_id?: string;
}

/** A pipe row's counts and score; the score is null when nothing was mentioned. */
function counts(r: SentimentRow | undefined): SentimentCounts {
  const positive = num(r?.positive), neutral = num(r?.neutral), negative = num(r?.negative);
  const score = Number(r?.avg_sentiment);
  return {
    answers: num(r?.answers),
    positive, neutral, negative,
    score: positive + neutral + negative > 0 && Number.isFinite(score) ? score : null,
  };
}

export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const topicId = sp.get('topic_id');
  const dateFrom = (sp.get('date_from') || '2000-01-01').split('T')[0];
  const dateTo = (sp.get('date_to') || '2100-01-01').split('T')[0];
  const model = sp.get('model');
  const brandName = sp.get('brand_name');
  const brandDomain = sp.get('brand_domain');
  const granularity = sp.get('granularity');

  const promptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  const brandInfo = new Map<string, { name: string; domain: string | null; isPrimary: boolean }>();
  for (const b of ws.trackedBrands) brandInfo.set(b.brand_id, { name: b.name, domain: b.domain, isPrimary: b.kind === 'own' });
  const wantDomain = normalizeDomain(brandDomain);
  const wantName = (brandName ?? '').trim().toLowerCase();
  let brandId: string | null = null;
  for (const [id, info] of brandInfo) {
    const bd = normalizeDomain(info.domain);
    if (wantDomain && bd && bd === wantDomain) { brandId = id; break; }
    if (!wantDomain && wantName && info.name.trim().toLowerCase() === wantName) { brandId = id; break; }
  }
  if (!brandId) brandId = [...brandInfo.entries()].find(([, i]) => i.isPrimary)?.[0] ?? [...brandInfo.keys()][0] ?? null;

  const cp: PipeParams = { workspace_id: workspaceId, date_from: dateFrom, date_to: dateTo };
  if (filterValue(model)) cp.platform = model;
  if (filterValue(topicId)) cp.topic_id = topicId;
  Object.assign(cp, promptIdsParam(promptIds));
  const bp = { ...cp, brand_id: brandId ?? '00000000-0000-0000-0000-000000000000' };
  const tp = granularity === 'week' || granularity === 'month' ? { ...bp, granularity } : bp;
  const trackedIds = [...brandInfo.keys()];

  return time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-sentiment-overview:v4',
    params: { ...tp, workspace_id: undefined, brands: ws.trackedBrands.map((b) => `${b.brand_id}:${b.name}:${b.domain ?? ''}:${b.kind}`) },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.timeseries.length,
    compute: async () => {
      const [summaryRows, tsRows, brandRows] = await Promise.all([
        queryPipe<SentimentRow>('sentiment_summary', bp),
        queryPipe<SentimentRow>('sentiment_timeseries', tp),
        trackedIds.length
          ? queryPipe<SentimentRow>('sentiment_brand_breakdown', { ...cp, brands: trackedIds })
          : Promise.resolve([] as SentimentRow[]),
      ]);
      const summary = counts(summaryRows[0]);
      const timeseries = tsRows.map((r) => ({ date: String(r.date), ...counts(r) }));
      const byId = new Map(brandRows.map((r) => [String(r.brand_id), r]));
      const brands = [...brandInfo.entries()].map(([id, info]) => ({
        brandId: id,
        name: info.name,
        domain: info.domain,
        isOwn: info.isPrimary,
        ...counts(byId.get(id)),
      })).sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || b.answers - a.answers);
      return { summary, timeseries, brands };
    },
  }));
});
