/**
 * The AI Traffic Analytics payload (KPIs, chart series, platform / country / bot-type / status cuts)
 * from ONE pipe, ai_traffic_overview, cached whole under 'traffic'. Any server caller that needs AI
 * traffic totals (the Home card, a report) calls loadAiTrafficOverview and shares the cached payload.
 */
import { queryPipe } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { normalizeCountryName } from './countries';
import { platformColor, platformLogo, platformName } from '@/lib/platforms';
import { pctChange, trafficWindow, windowIsLive, type TrafficWindow } from './window';

/** One row of ai_traffic_overview. Every kind carries every column (see the pipe). */
export interface OverviewRow {
  kind: 'kpis' | 'series' | 'platform_series' | 'platform' | 'country' | 'bot_type' | 'status_code';
  /** The date for series kinds; 1970-01-01 for the rest. */
  day: string;
  dim: string;
  bot: number;
  human: number;
  total: number;
  p_bot: number;
  p_human: number;
  p_total: number;
  bot_pages: number;
  spoofed_visits: number;
  bot_type: string;
  bot_name: string;
}

interface TrafficTotals { totalVisits: number; botVisits: number; humanVisits: number; spoofedVisits: number }
interface TrendPoint { date: string; botVisits: number; humanVisits: number; totalVisits: number }
interface PlatformTrendPoint { date: string; botVisits: number; humanVisits: number }
interface PlatformCard {
  platform: string; platformName: string; botVisits: number; humanVisits: number;
  botVisitsChange: number; humanVisitsChange: number; color: string; icon?: string;
}
interface TopPlatform {
  platform: string; platformName: string; botVisits: number; humanVisits: number; totalVisits: number;
  botType: string; botName: string; botVisitsChange: number; humanVisitsChange: number; totalVisitsChange: number;
  color: string; icon: string;
}
interface TopCountry {
  country: string; botVisits: number; humanVisits: number; totalVisits: number;
  botVisitsChange: number; humanVisitsChange: number; totalVisitsChange: number;
}
interface BotTypeShare { botType: string; count: number; percentage: number }
interface StatusCodeShare { code: number; botVisits: number; urls: number; percentage: number; change: number }

export interface AiTrafficOverview {
  totals: TrafficTotals;
  prevTotals: { botVisits: number; humanVisits: number; totalVisits: number };
  trendData: TrendPoint[];
  platformTrendData: Record<string, PlatformTrendPoint[]>;
  platformCards: PlatformCard[];
  topPlatforms: TopPlatform[];
  topCountries: TopCountry[];
  botTypeDistribution: BotTypeShare[];
  statusCodes: StatusCodeShare[];
  dateRange: { start: string; end: string };
}

/** The four platforms the chart shows as cards next to "All Platforms". */
const CARD_PLATFORMS = ['chatgpt', 'perplexity', 'claude', 'gemini'];

const n = (v: unknown) => Number(v) || 0;

/** Turn the pipe's tagged rows into the dashboard payload. Pure, so it is tested without Tinybird. */
export function buildOverview(rows: OverviewRow[], window: Pick<TrafficWindow, 'date_from' | 'date_to'>): AiTrafficOverview {
  const byKind = (k: OverviewRow['kind']) => rows.filter((r) => r.kind === k);

  const k = byKind('kpis')[0];
  const totals: TrafficTotals = {
    totalVisits: n(k?.total), botVisits: n(k?.bot), humanVisits: n(k?.human), spoofedVisits: n(k?.spoofed_visits),
  };
  const prevTotals = { botVisits: n(k?.p_bot), humanVisits: n(k?.p_human), totalVisits: n(k?.p_total) };

  const trendData = byKind('series')
    .map((r) => ({ date: r.day, botVisits: n(r.bot), humanVisits: n(r.human), totalVisits: n(r.total) }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const platformTrendData: Record<string, PlatformTrendPoint[]> = {};
  for (const r of [...byKind('platform_series')].sort((a, b) => a.day.localeCompare(b.day))) {
    (platformTrendData[r.dim] ||= []).push({ date: r.day, botVisits: n(r.bot), humanVisits: n(r.human) });
  }

  const platRows = byKind('platform');
  const platMap = new Map(platRows.map((r) => [r.dim, r]));
  const topPlatforms: TopPlatform[] = platRows.map((r) => ({
    platform: r.dim, platformName: platformName(r.dim), botVisits: n(r.bot), humanVisits: n(r.human), totalVisits: n(r.total),
    botType: r.bot_type, botName: r.bot_name,
    botVisitsChange: pctChange(n(r.bot), n(r.p_bot)), humanVisitsChange: pctChange(n(r.human), n(r.p_human)),
    totalVisitsChange: pctChange(n(r.total), n(r.p_total)),
    color: platformColor(r.dim), icon: platformLogo(r.dim),
  })).sort((a, b) => b.totalVisits - a.totalVisits);

  const platformCards: PlatformCard[] = [
    {
      platform: 'all', platformName: 'All Platforms', botVisits: totals.botVisits, humanVisits: totals.humanVisits,
      botVisitsChange: pctChange(totals.botVisits, prevTotals.botVisits),
      humanVisitsChange: pctChange(totals.humanVisits, prevTotals.humanVisits), color: platformColor('all'),
    },
    ...CARD_PLATFORMS.map((pk) => {
      const r = platMap.get(pk);
      return {
        platform: pk, platformName: platformName(pk), botVisits: n(r?.bot), humanVisits: n(r?.human),
        botVisitsChange: pctChange(n(r?.bot), n(r?.p_bot)), humanVisitsChange: pctChange(n(r?.human), n(r?.p_human)),
        color: platformColor(pk), icon: platformLogo(pk),
      };
    }),
  ];

  // Countries arrive as codes from some sources and names from others: merge the spellings, then
  // recompute the change on the merged totals.
  const countryAgg = new Map<string, { b: number; h: number; t: number; pb: number; ph: number; pt: number }>();
  for (const r of byKind('country')) {
    const name = normalizeCountryName(r.dim);
    if (!name) continue;
    const a = countryAgg.get(name) ?? { b: 0, h: 0, t: 0, pb: 0, ph: 0, pt: 0 };
    a.b += n(r.bot); a.h += n(r.human); a.t += n(r.total);
    a.pb += n(r.p_bot); a.ph += n(r.p_human); a.pt += n(r.p_total);
    countryAgg.set(name, a);
  }
  const topCountries: TopCountry[] = [...countryAgg].map(([country, a]) => ({
    country, botVisits: a.b, humanVisits: a.h, totalVisits: a.t,
    botVisitsChange: pctChange(a.b, a.pb), humanVisitsChange: pctChange(a.h, a.ph), totalVisitsChange: pctChange(a.t, a.pt),
  })).sort((a, b) => b.totalVisits - a.totalVisits);

  const btRows = byKind('bot_type').filter((r) => r.dim && r.dim !== 'Human Visit');
  const totalBot = btRows.reduce((s, r) => s + n(r.bot), 0);
  const botTypeDistribution = btRows
    .map((r) => ({ botType: r.dim, count: n(r.bot), percentage: totalBot > 0 ? (n(r.bot) / totalBot) * 100 : 0 }))
    .sort((a, b) => b.count - a.count);

  // What bots got back: every code seen, with the pages it happened on.
  const statusRows = byKind('status_code');
  const statusBots = statusRows.reduce((s, r) => s + n(r.bot), 0);
  const statusCodes = statusRows
    .filter((r) => Number(r.dim) > 0 && n(r.bot) > 0)
    .map((r) => ({
      code: Number(r.dim), botVisits: n(r.bot), urls: n(r.bot_pages),
      percentage: statusBots > 0 ? (n(r.bot) / statusBots) * 100 : 0,
      change: pctChange(n(r.bot), n(r.p_bot)),
    }))
    .sort((a, b) => a.code - b.code);

  return {
    totals, prevTotals, trendData, platformTrendData, platformCards, topPlatforms, topCountries,
    botTypeDistribution, statusCodes, dateRange: { start: window.date_from, end: window.date_to },
  };
}

/** Nothing recorded and nothing dropped: cached for a minute only, so a first visit shows up fast. */
export const overviewIsEmpty = (o: AiTrafficOverview) => o.totals.totalVisits === 0 && o.totals.spoofedVisits === 0;

/** Seconds a live window (one that reaches today) is cached; ingest bumps the version at most this often. */
export const LIVE_TTL_SECONDS = 300;

/**
 * The cached overview for a workspace. `workspaceId` must come from getWorkspaceContext.
 * One pipe call on a miss; one Redis GET on a hit.
 */
export async function loadAiTrafficOverview(
  workspaceId: string,
  opts: { startDate?: string | null; endDate?: string | null; platform?: string | null; now?: number } = {},
): Promise<AiTrafficOverview> {
  const window = trafficWindow(opts.startDate, opts.endDate, opts.now);
  const platform = opts.platform && opts.platform !== 'all' ? opts.platform : undefined;
  return withViewCache({
    workspaceId,
    domain: 'traffic',
    view: 'ai-traffic-overview',
    params: { ...window, platform },
    ttlSeconds: windowIsLive(window.date_to, opts.now) ? LIVE_TTL_SECONDS : undefined,
    isEmpty: overviewIsEmpty,
    compute: async () => buildOverview(
      await queryPipe<OverviewRow>('ai_traffic_overview', { workspace_id: workspaceId, ...window, ...(platform ? { platform } : {}) }),
      window,
    ),
  });
}
