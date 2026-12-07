/**
 * Shopping brand rankings for the Top Visible Brands card: AI Visibility's payload shape, so the same
 * card renders it, one Tinybird request per dimension with both windows. Brands are the tracked ones
 * plus the most visible others: shopping cards are mostly from brands nobody added as a competitor,
 * so tracked brands alone would leave the card empty for most stores.
 */

import { queryPipe } from '@/lib/tinybird/query';
import type { BrandRankings, RankingBrand, RankingDimension, RankingRow } from '@/lib/ai-visibility/brand-rankings';
import { basePipeParams, previousFrom, UNBRANDED_ID, type ShoppingContext } from './api-context';
import { promptMetaLoader } from './prompt-meta';
import { utcDay } from '@/lib/dates/utc';

/** Untracked brands shown beside the tracked ones, by product cards in the window. */
const TOP_OTHERS = 12;

/** One brand in one group from shopping_brand_rankings, with the group's totals. Numbers may arrive as strings. */
interface RankingCell {
  grp: string;
  brand_id?: string | null;
  brand_name?: string | null;
  cards?: number | string | null;
  total?: number | string | null;
  total_prev?: number | string | null;
  executions_with_brand?: number | string | null;
  executions_with_brand_prev?: number | string | null;
  position?: number | string | null;
  position_prev?: number | string | null;
  share_of_voice?: number | string | null;
  share_of_voice_prev?: number | string | null;
}

const fin = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const pos = (v: unknown) => { const n = fin(v); return n ? n : null; };
const pct = (cur: number | null, prev: number | null) =>
  cur == null || prev == null || prev === 0 ? null : Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10;
const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

export async function getShoppingBrandRankings(ctx: ShoppingContext, dimension: RankingDimension): Promise<BrandRankings> {
  const prompts = dimension === 'prompt' ? promptMetaLoader(ctx.supabase, ctx.workspaceId) : null;
  const cells = await queryPipe<RankingCell>('shopping_brand_rankings', {
    ...basePipeParams(ctx), dimension,
    prev_date_from: previousFrom(ctx.startDate, ctx.endDate),
    prev_date_to: dayBefore(ctx.startDate),
  });
  const meta = prompts ? await prompts(cells.map((c) => String(c.grp))) : null;
  const promptNames = new Map<string, string>();
  for (const [id, m] of meta ?? []) promptNames.set(id, m.prompt_text);
  return rankings(ctx, dimension, cells, promptNames);
}

function dayBefore(day: string): string {
  return utcDay(Date.parse(`${day}T00:00:00Z`) - 86_400_000);
}

function rankings(ctx: Pick<ShoppingContext, 'brandsById' | 'topicNames'>, dimension: RankingDimension, cells: RankingCell[], promptNames: Map<string, string>): BrandRankings {
  // Which brands: tracked, plus the others with the most product cards in the window.
  const cardsByBrand = new Map<string, { cards: number; name: string }>();
  for (const c of cells) {
    if (!c.brand_id || c.brand_id === UNBRANDED_ID) continue;
    const e = cardsByBrand.get(c.brand_id) ?? { cards: 0, name: c.brand_name || '' };
    e.cards += Number(c.cards) || 0;
    cardsByBrand.set(c.brand_id, e);
  }
  const brands: RankingBrand[] = [...ctx.brandsById.values()].map((b) => ({ id: b.brand_id, name: b.name, domain: b.domain, isOwn: b.isPrimary }));
  const tracked = new Set(brands.map((b) => b.id));
  const others = [...cardsByBrand.entries()]
    .filter(([id, e]) => !tracked.has(id) && e.cards > 0)
    .sort((a, b) => b[1].cards - a[1].cards)
    .slice(0, TOP_OTHERS);
  for (const [id, e] of others) brands.push({ id, name: e.name || 'Unknown', domain: null, isOwn: false });
  const shown = new Set(brands.map((b) => b.id));

  const rows = new Map<string, RankingRow>();
  for (const c of cells) {
    const id = String(c.grp);
    const total = Number(c.total) || 0;
    if (total <= 0) continue;
    const name = dimension === 'platform' ? id : dimension === 'topic' ? ctx.topicNames.get(id) ?? '' : promptNames.get(id) ?? '';
    if (!rows.has(id)) rows.set(id, { id, name, executions: total, cells: {} });
    if (!c.brand_id || !shown.has(c.brand_id)) continue;
    const visibility = rate(Number(c.executions_with_brand) || 0, total);
    if (!visibility) continue;
    const position = pos(c.position);
    const shareOfVoice = fin(c.share_of_voice);
    rows.get(id)!.cells[String(c.brand_id)] = {
      visibility,
      visibilityChange: pct(visibility, rate(Number(c.executions_with_brand_prev) || 0, Number(c.total_prev) || 0)),
      position,
      positionChange: pct(pos(c.position_prev), position), // reversed: a smaller position is better
      sentiment: null,
      sentimentChange: null,
      shareOfVoice,
      shareOfVoiceChange: pct(shareOfVoice, fin(c.share_of_voice_prev)),
    };
  }

  // A deleted topic or prompt has no name to show and nothing to act on.
  const out = [...rows.values()].filter((r) => r.name).sort((a, b) => b.executions - a.executions);
  return { dimension, brands, rows: out };
}
