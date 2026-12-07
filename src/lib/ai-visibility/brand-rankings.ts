/**
 * Every tracked brand's visibility, position, sentiment and share of voice per topic, platform or
 * prompt, against the previous equal window, from one brand_rankings.pipe request cached whole under
 * 'visibility'. All four metrics travel, so the dropdown re-sorts in the browser. Nothing is truncated:
 * a group no tracked brand reached is an answer too.
 */

import type { Db } from '@/lib/supabase/db';
import { queryPipe } from '@/lib/tinybird/query';
import { fetchTrackedBrands, type TrackedBrand } from '@/lib/ai-visibility/workspace-brands';
import { promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { utcDay } from '@/lib/dates/utc';

export type RankingDimension = 'topic' | 'platform' | 'prompt';

export interface RankingBrand {
  id: string;
  name: string;
  domain: string | null;
  isOwn: boolean;
}

/** One brand in one group. Changes are relative (%), position's reversed so that positive is better. */
export interface RankingCell {
  visibility: number;
  visibilityChange: number | null;
  position: number | null;
  positionChange: number | null;
  sentiment: number | null;
  sentimentChange: number | null;
  shareOfVoice: number | null;
  shareOfVoiceChange: number | null;
}

export interface RankingRow {
  id: string;
  /** Topic name or prompt text; platforms are named by the client, from their key. */
  name: string;
  executions: number;
  cells: Record<string, RankingCell>;
}

export interface BrandRankings {
  dimension: RankingDimension;
  brands: RankingBrand[];
  rows: RankingRow[];
}

/** A finite number or null: ClickHouse averages over no rows come back as NaN or null. */
const fin = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
// Position 0 is "never ranked".
const pos = (v: unknown) => { const n = fin(v); return n ? n : null; };
const pct = (cur: number | null, prev: number | null) =>
  cur == null || prev == null || prev === 0 ? null : Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10;
const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

/** The window of the same length that ends the day before `from`. */
function previousWindow(from: string, to: string) {
  const day = 86_400_000;
  const start = Date.parse(`${from}T00:00:00Z`);
  const len = Math.round((Date.parse(`${to}T00:00:00Z`) - start) / day) + 1;
  return { from: utcDay(start - len * day), to: utcDay(start - day) };
}

/** One brand in one group from brand_rankings, with the group's totals. Numbers may arrive as strings. */
interface RankingPipeCell {
  grp: string;
  brand_id?: string | null;
  total?: unknown; total_prev?: unknown;
  executions_with_brand?: unknown; executions_with_brand_prev?: unknown;
  position?: unknown; position_prev?: unknown;
  sentiment?: unknown; sentiment_prev?: unknown;
  share_of_voice?: unknown; share_of_voice_prev?: unknown;
}

export interface BrandRankingsOpts {
  admin: Db;
  workspaceId: string;
  /** Tracked brands (own + competitor), from the workspace context. Read from Postgres when absent. */
  tracked?: TrackedBrand[];
  /** Topic names by id, from the workspace context. Read from Postgres when absent. */
  topicNames?: Map<string, string>;
  dimension: RankingDimension;
  startDate: string;
  endDate: string;
  platform?: string | null;
  topicId?: string | null;
  promptIds?: string[];
}

export async function getBrandRankings(o: BrandRankingsOpts): Promise<BrandRankings> {
  const namesP = groupNames(o);
  const tracked = o.tracked ?? await fetchTrackedBrands(o.admin, o.workspaceId);
  const brands: RankingBrand[] = tracked.map((b) => ({
    id: b.id, name: b.canonical_name || b.primary_domain || 'Unknown', domain: b.primary_domain ?? null, isOwn: b.kind === 'own',
  }));
  if (!brands.length) return { dimension: o.dimension, brands, rows: [] };

  const prev = previousWindow(o.startDate, o.endDate);
  const [cells, names] = await Promise.all([
    queryPipe<RankingPipeCell>('brand_rankings', {
      workspace_id: o.workspaceId,
      dimension: o.dimension,
      brands: brands.map((b) => b.id),
      date_from: o.startDate,
      date_to: o.endDate,
      prev_date_from: prev.from,
      prev_date_to: prev.to,
      platform: o.platform ?? undefined,
      topic_id: o.topicId ?? undefined,
      ...promptIdsParam(o.promptIds),
    }),
    namesP,
  ]);

  const rows = new Map<string, RankingRow>();
  for (const c of cells) {
    const id = String(c.grp);
    const total = Number(c.total) || 0;
    if (total <= 0) continue;
    if (!rows.has(id)) rows.set(id, { id, name: o.dimension === 'platform' ? id : names.get(id) ?? '', executions: total, cells: {} });
    // A group no tracked brand reached comes back once, with no brand: the row stays, empty.
    const visibility = rate(Number(c.executions_with_brand) || 0, total);
    if (!c.brand_id || !visibility) continue;
    const position = pos(c.position);
    const sentiment = fin(c.sentiment);
    const shareOfVoice = fin(c.share_of_voice);
    rows.get(id)!.cells[String(c.brand_id)] = {
      visibility,
      visibilityChange: pct(visibility, rate(Number(c.executions_with_brand_prev) || 0, Number(c.total_prev) || 0)),
      position,
      // Reversed: a smaller position is the improvement.
      positionChange: pct(pos(c.position_prev), position),
      sentiment,
      sentimentChange: pct(sentiment, fin(c.sentiment_prev)),
      shareOfVoice,
      shareOfVoiceChange: pct(shareOfVoice, fin(c.share_of_voice_prev)),
    };
  }

  // Groups whose topic or prompt has since been deleted have no name to show and nothing to act on.
  const out = [...rows.values()].filter((r) => r.name).sort((a, b) => b.executions - a.executions);
  return { dimension: o.dimension, brands, rows: out };
}

/** Topic names (context) or prompt texts (Postgres) by id. Paged: PostgREST caps a response at 1,000 rows. */
async function groupNames(o: BrandRankingsOpts): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (o.dimension === 'platform') return names;
  if (o.dimension === 'topic' && o.topicNames) return o.topicNames;
  const page = async (from: number): Promise<Array<[string, string]> | null> => {
    if (o.dimension === 'topic') {
      const { data } = await o.admin.from('ai_topics').select('id, name')
        .eq('workspace_id', o.workspaceId).order('id').range(from, from + 999);
      return data && data.map((r) => [r.id, r.name || '']);
    }
    const { data } = await o.admin.from('ai_prompts').select('id, prompt_text')
      .eq('workspace_id', o.workspaceId).order('id').range(from, from + 999);
    return data && data.map((r) => [r.id, r.prompt_text || '']);
  };
  for (let from = 0; ; from += 1000) {
    const rows = await page(from);
    for (const [id, name] of rows ?? []) names.set(id, name);
    if (!rows || rows.length < 1000) return names;
  }
}
