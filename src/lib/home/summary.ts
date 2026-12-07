/**
 * Everything the Home dashboard shows, assembled on the server in one pass instead of a chain of
 * browser round trips. Split by how fast it changes: analytics (visibility, organic, AI traffic) moves
 * when a sync lands, so it is one stale-while-revalidate Redis entry; agent counts move when someone
 * clicks a status, so they are read live, all at once.
 */
import { cachedQueryPipe, cachedQueryPipeOrganic, queryPipe } from '@/lib/tinybird/query';
import type { WorkspaceContext } from '@/lib/workspace-context';
import { DEFAULT_HOME_RANGE, type HomeRange } from './range';
import { resolvePeriod } from '@/lib/gsc/dashboard';
import { workspaceCanAccess } from '@/lib/entitlements/server';
import { utcDay } from '@/lib/dates/utc';
import type { Db } from '@/lib/supabase/db';

const DAY = 24 * 60 * 60 * 1000;
const pctChange = (cur: number, prev: number) => (prev === 0 ? (cur > 0 ? 100 : 0) : ((cur - prev) / prev) * 100);

export interface AiKpis {
  visibility: number;
  sentiment: number;
  position: number;
  visibilityChange: number;
  sentimentChange: number;
  positionChange: number;
  /** The workspace tracks at least one prompt. */
  hasPrompts: boolean;
  /** At least one answer was collected in the window, so `visibility` is a measurement and not a 0. */
  hasAnswers: boolean;
}

/* Each loader takes a day count and compares it against the equally long window before it, so
   "last 7 days" is measured against the 7 before rather than against a fixed month. The windows
   themselves live in ./range, which imports nothing, so the client can read them too. */
export { toHomeRange, type HomeRange } from './range';

/**
 * Headline AI-visibility numbers for the workspace's own brand, over `days` vs the `days` before.
 *
 * One Tinybird request: visibility_overview for the own brand with the previous window inline gives
 * both visibilities (mentioned executions over completed ones, as brand_visibility computes it) and
 * the brand's rank and sentiment. The own brand comes from the workspace context when there is one.
 */
export async function loadAiKpis(
  admin: Db, workspaceId: string, days: HomeRange = DEFAULT_HOME_RANGE, ctx?: Pick<WorkspaceContext, 'ownBrand'>,
): Promise<AiKpis> {
  const empty = { visibility: 0, sentiment: 0, position: 0, visibilityChange: 0, sentimentChange: 0, positionChange: 0 };
  let ownBrandId = ctx ? ctx.ownBrand?.brand_id ?? null : null;
  if (!ctx) {
    const { data } = await admin.from('workspace_brands').select('id').eq('workspace_id', workspaceId).eq('kind', 'own').maybeSingle();
    ownBrandId = (data as { id?: string } | null)?.id ?? null;
  }

  // No brand configured yet: a cheap "any prompts?" probe so the card can show its empty state.
  if (!ownBrandId) {
    const { count } = await admin
      .from('ai_prompts').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId);
    return { ...empty, hasPrompts: (count || 0) > 0, hasAnswers: false };
  }

  const now = new Date();
  const rows = await queryPipe<Record<string, unknown>>('visibility_overview', {
    workspace_id: workspaceId, brand_id: ownBrandId, brands: [ownBrandId],
    date_from: utcDay(new Date(now.getTime() - days * DAY)), date_to: utcDay(now),
    prev_date_from: utcDay(new Date(now.getTime() - 2 * days * DAY)), prev_date_to: utcDay(new Date(now.getTime() - (days + 1) * DAY)),
    source_limit: 0,
  });
  const kpis = aiKpisFromOverview(rows, empty);
  if (kpis.hasAnswers) return kpis;
  // No answers yet (no collector key, or before the first run): whether prompts exist decides
  // between "set it up" and "waiting for answers".
  const { count } = await admin
    .from('ai_prompts').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId);
  return { ...kpis, hasPrompts: (count || 0) > 0 };
}

/** Pure: the Home AI card from visibility_overview rows (own brand only). */
export function aiKpisFromOverview(rows: Array<Record<string, unknown>>, empty: Omit<AiKpis, 'hasPrompts' | 'hasAnswers'>): AiKpis {
  const n = (v: unknown) => Number(v) || 0;
  const pct = (m: number, total: number) => Math.round((total > 0 ? Math.round((m / total) * 10_000) / 10_000 : 0) * 100);
  const total = n(rows.find((r) => r.section === 'exec_total')?.completed);
  const prevTotal = rows.filter((r) => r.section === 'exec_platform').reduce((s, r) => s + n(r.completed_prev), 0);
  const kpi = rows.find((r) => r.section === 'kpi');
  const own = rows.find((r) => r.section === 'brand');
  const visibility = pct(n(kpi?.ewb), total);
  const prevVisibility = pct(n(own?.ewb_prev), prevTotal);
  return {
    ...empty,
    visibility,
    sentiment: n(own?.avg_sentiment),
    position: n(own?.avg_rank),
    visibilityChange: prevVisibility > 0 ? ((visibility - prevVisibility) / prevVisibility) * 100 : 0,
    // Answers imply prompts; with none, loadAiKpis asks whether prompts exist.
    hasPrompts: total > 0,
    hasAnswers: total > 0,
  };
}

export interface OrganicKpis {
  clicks: number;
  impressions: number;
  position: number;
  clicksChange: number;
  impressionsChange: number;
  positionChange: number;
}

/** GSC clicks, impressions and position over `days`. Null when no Search Console site is set up. */
export async function loadOrganicKpis(admin: Db, workspaceId: string, days: HomeRange = DEFAULT_HOME_RANGE): Promise<OrganicKpis | null> {
  const { data: cfg } = await admin
    .from('gsc_site_configs')
    .select('site_url')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  const siteUrl = (cfg as { site_url?: string } | null)?.site_url;
  if (!siteUrl) return null;

  // Same pipe and period rule as /api/organic/gsc/kpis, so the numbers match the Organic page.
  const period = resolvePeriod(new URLSearchParams({ range: `${days}d` }));
  const rows = await cachedQueryPipeOrganic<{ period: string; clicks: number; impressions: number; position: number }>(
    'gsc_kpis_totals',
    { workspace_id: workspaceId, site_url: siteUrl, ...period },
  );
  const cur = rows.find((r) => r.period === 'current');
  const prev = rows.find((r) => r.period === 'previous');
  const pct = (c: number, p: number) => (p > 0 ? Math.round((100 * (c - p)) / p * 10) / 10 : 0);
  const n = (v: unknown) => Number(v) || 0;
  return {
    clicks: n(cur?.clicks),
    impressions: n(cur?.impressions),
    position: n(cur?.position),
    clicksChange: pct(n(cur?.clicks), n(prev?.clicks)),
    impressionsChange: pct(n(cur?.impressions), n(prev?.impressions)),
    // Lower is better, so a falling position reads as a positive change.
    positionChange: pct(n(prev?.position), n(cur?.position)),
  };
}

type PlatformVisits = { bot: number; human: number };
export interface AiTrafficSummary {
  configured: boolean;
  data: {
    chatgpt: PlatformVisits;
    perplexity: PlatformVisits;
    google: PlatformVisits;
    claude: PlatformVisits;
    bing: PlatformVisits;
    totals: { totalVisits: number; botVisits: number; humanVisits: number; humanChange: number; botChange: number };
  } | null;
}

const TRAFFIC_PROVIDERS = ['wordpress', 'vercel', 'cloudflare', 'framer', 'webflow'];

/**
 * AI traffic totals and the per-platform split, over `days` vs the `days` before.
 * Two pipes: the KPI totals and the platform breakdown. Nothing else on the card needs a query.
 */
export async function loadAiTrafficSummary(
  admin: Db, workspaceId: string, days: HomeRange = DEFAULT_HOME_RANGE, ctx?: WorkspaceContext,
): Promise<AiTrafficSummary> {
  // The connection check and the plan check are independent: one wave (the plan from the context).
  const [{ data: connections }, access] = await Promise.all([
    admin
      .from('connections')
      .select('provider, config')
      .eq('workspace_id', workspaceId)
      .eq('is_active', true)
      .eq('provider_category', 'plugin')
      .in('provider', TRAFFIC_PROVIDERS),
    workspaceCanAccess(admin, workspaceId, 'ai_traffic', ctx),
  ]);

  // A WordPress row exists as soon as a key is generated; it only tracks once the plugin connects.
  const configured = ((connections ?? []) as { provider: string; config: { status?: string } | null }[])
    .some((c) => c.provider !== 'wordpress' || c.config?.status === 'connected');
  if (!configured) return { configured: false, data: null };

  // AI Traffic is a Pro+ feature; a lower plan gets the connected-but-empty card.
  if (!access.allowed) return { configured: true, data: null };

  // The current window and the equal window before it, for the card's deltas.
  const end = new Date();
  const start = new Date(end.getTime() - days * DAY);
  const prevEnd = new Date(start.getTime() - DAY);
  const prevStart = new Date(prevEnd.getTime() - days * DAY);
  const range = {
    workspace_id: workspaceId,
    date_from: utcDay(start), date_to: utcDay(end),
    prev_date_from: utcDay(prevStart), prev_date_to: utcDay(prevEnd),
  };

  const [kpiRows, platRows] = await Promise.all([
    cachedQueryPipe<{ period: string; total_visits: number; bot_visits: number; human_visits: number }>('ai_traffic_kpis', range),
    cachedQueryPipe<{ dim: string; bot: number; human: number }>('ai_traffic_dimension', { ...range, dimension: 'platform', limit: 100 }),
  ]);

  const c = kpiRows.find((r) => r.period === 'current');
  const p = kpiRows.find((r) => r.period === 'previous');
  const bot = Number(c?.bot_visits) || 0;
  const human = Number(c?.human_visits) || 0;
  const byPlatform = new Map(platRows.map((r) => [r.dim, r]));
  const visits = (key: string): PlatformVisits => ({
    bot: Number(byPlatform.get(key)?.bot) || 0,
    human: Number(byPlatform.get(key)?.human) || 0,
  });

  return {
    configured: true,
    data: {
      chatgpt: visits('chatgpt'),
      perplexity: visits('perplexity'),
      google: visits('google'),
      claude: visits('claude'),
      bing: visits('bing'),
      totals: {
        totalVisits: Number(c?.total_visits) || 0,
        botVisits: bot,
        humanVisits: human,
        humanChange: pctChange(human, Number(p?.human_visits) || 0),
        botChange: pctChange(bot, Number(p?.bot_visits) || 0),
      },
    },
  };
}

/** `${surface}:${status}` → count. Surfaces: a task domain, `reddit`, `backlinks`, `site_health`. */
