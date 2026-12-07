/**
 * What a model needs to know about a workspace before it does anything: the business (the same
 * Brand Brain block every in-app agent starts with), what is connected and tracked, the plan and
 * credits, and the headline numbers. One shared tool, get_context, offers these on MCP, where a
 * client starts knowing nothing. In the app the Brand Brain block is already in every prompt, so
 * only the headline (get_site_baseline) is a tool there.
 */
import { z } from 'zod';
import { queryPipe } from '@/lib/tinybird/query';
import { resolveGscSite, resolveGa4Property, resolveOwnBrandId } from '@/lib/metrics/identifiers';
import { pipeDateParams, resolvePeriod } from '@/lib/insight';
import { loadBrainBlock } from '@/lib/brain/block';
import { listCompetitors, promptLimit } from '@/lib/tracking';
import { getCreditStatus } from '@/lib/services/credits';
import { getOrgIdFromWorkspace } from '@/lib/services/ai-usage-logger';
import { getWorkspacePlanName } from '@/lib/entitlements/server';
import { isCloud } from '@/lib/edition';
import { createRegistry } from '@/lib/edition/registry';
import { defineOp } from './define';
import type { OpContext } from './types';

type Row = Record<string, unknown>;

/** An extra part of get_workspace_context, added by a paid feature from ee/ (Site Health). */
export interface WorkspaceContextSection {
  key: string;
  read: (ctx: OpContext) => Promise<unknown>;
}

export const workspaceContextSections = createRegistry<WorkspaceContextSection>();
const n = (v: unknown) => Number(v ?? 0) || 0;

/** Sum GSC daily rows into totals + a first-half vs second-half clicks trend. */
function summarizeGscDaily(rows: Row[]) {
  const totals = rows.reduce<{ clicks: number; impressions: number }>(
    (acc, r) => ({ clicks: acc.clicks + n(r.clicks), impressions: acc.impressions + n(r.impressions) }),
    { clicks: 0, impressions: 0 },
  );
  const mid = Math.floor(rows.length / 2);
  const clicksOf = (rs: Row[]) => rs.reduce((s, r) => s + n(r.clicks), 0);
  const firstHalf = clicksOf(rows.slice(0, mid));
  const secondHalf = clicksOf(rows.slice(mid));
  const trend_pct = firstHalf > 0 ? Math.round(((secondHalf - firstHalf) / firstHalf) * 100) : null;
  return {
    clicks: totals.clicks,
    impressions: totals.impressions,
    // A fraction, as query_metrics reports it, so the two never disagree by a factor of 100.
    ctr: totals.impressions > 0 ? +(totals.clicks / totals.impressions).toFixed(4) : 0,
    days: rows.length,
    clicks_trend_pct: trend_pct, // second half of the period vs the first half
  };
}

/** Connection providers, as a person names them. */
const PROVIDER_LABEL: Record<string, string> = {
  google_search_console: 'Google Search Console', google_analytics: 'Google Analytics 4', bing_webmaster_tools: 'Bing Webmaster Tools',
  wordpress: 'WordPress', webflow: 'Webflow', ghost: 'Ghost', sanity: 'Sanity', framer: 'Framer', slack: 'Slack', github: 'GitHub', cloudflare: 'Cloudflare',
};

export const workspaceContextOp = defineOp({
  name: 'get_workspace_context',
  title: 'Workspace',
  risk: 'read',
  access: 'core',
  description:
    'The workspace at a glance: the brand, tracked competitors, connected integrations, what is tracked and when it last ran, and the plan. Call first.',
  input: z.object({}),
  execute: async (_input, ctx) => {
    const db = ctx.db;
    const [{ data: ws }, { data: brand }, competitors, limit, { data: conns }, { data: lastRun }, { count: topics }, plan, orgId, sections] = await Promise.all([
      db.from('workspaces').select('id, name, slug').eq('id', ctx.workspaceId).maybeSingle(),
      db.from('brand_profiles').select('brand_name, brand_url, primary_market, primary_language, aliases').eq('workspace_id', ctx.workspaceId).maybeSingle(),
      listCompetitors(db, { workspaceId: ctx.workspaceId }).catch(() => []),
      promptLimit(db, ctx.workspaceId).catch(() => null),
      db.from('connections').select('provider, name, provider_category, created_at').eq('workspace_id', ctx.workspaceId).eq('is_active', true),
      db.from('ai_prompts').select('last_run_at').eq('workspace_id', ctx.workspaceId).not('last_run_at', 'is', null).order('last_run_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('ai_topics').select('id', { count: 'exact', head: true }).eq('workspace_id', ctx.workspaceId),
      isCloud ? getWorkspacePlanName(db, ctx.workspaceId).catch(() => null) : null,
      isCloud ? getOrgIdFromWorkspace(db, ctx.workspaceId).catch(() => null) : null,
      Promise.all(workspaceContextSections.list().map(async (s) => [s.key, await s.read(ctx).catch(() => null)] as const)),
    ]);
    const credits = orgId ? await getCreditStatus(db, orgId).catch(() => null) : null;
    const b = brand as { brand_name?: string; brand_url?: string; primary_market?: string; primary_language?: string; aliases?: string[] } | null;
    return {
      workspace: ws,
      brand: b ? { name: b.brand_name ?? null, site: b.brand_url ?? null, market: b.primary_market ?? null, language: b.primary_language ?? null, aliases: b.aliases ?? [] } : null,
      competitors: { count: competitors.length, tracked: competitors.slice(0, 25).map((c) => ({ name: c.name, domain: c.domain })) },
      connected: ((conns ?? []) as Array<{ provider: string; name: string | null; provider_category: string | null; created_at: string }>)
        .map((c) => ({ integration: PROVIDER_LABEL[c.provider] ?? c.provider, kind: c.provider_category, account: c.name, since: c.created_at?.slice(0, 10) })),
      tracking: {
        prompts: limit ? { used: limit.current_count, limit: limit.prompt_limit } : null,
        topics: topics ?? 0,
        prompts_last_ran: (lastRun as { last_run_at?: string } | null)?.last_run_at ?? null,
      },
      ...Object.fromEntries(sections),
      plan,
      credits: credits ? { available: credits.available, monthly: credits.monthlyCredits } : null,
      next: 'The business itself: get_context view brand. Numbers: get_context view headline, then query_metrics.',
    };
  },
});

export const brandContextOp = defineOp({
  name: 'get_brand_context',
  title: 'Brand Brain',
  risk: 'read',
  access: 'brand_brain',
  longText: true,
  description:
    'What the team has told Orchly about the business, exactly as Orchly\'s own agents read it: the profile, voice, strategy, company, audience and products, and the files. Read before writing anything for the brand.',
  input: z.object({}),
  page: '/brand-brain',
  execute: async (_input, ctx) => ({ brand_brain: await loadBrainBlock(ctx.db, ctx.workspaceId) }),
});

export const siteBaselineOp = defineOp({
  name: 'get_site_baseline',
  title: 'Site baseline',
  risk: 'read',
  // Reads Search Console, GA4 and AI visibility; each source is null when not connected.
  access: 'organic',
  description:
    'The site\'s headline in ONE call: Search Console totals, trend, top pages and queries, GA4 KPIs, AI visibility totals, and site size. ' +
    'The first call for any strategy, audit or "how are we doing" question; then query_metrics for breakdowns. ' +
    'Unconnected sources are null; a connected source that could not be read is named in `read_failed`, never call it unconnected.',
  input: z.object({
    date_from: z.string().optional().describe('YYYY-MM-DD, default 30 days ago'),
    date_to: z.string().optional().describe('YYYY-MM-DD, default today'),
  }),
  execute: async (input, ctx) => {
    const db = ctx.db;
    const period = resolvePeriod({ date_from: input.date_from, date_to: input.date_to });
    const dates = pipeDateParams(period);
    const { date_from, date_to } = dates;

    const [siteUrl, propertyId, brandId] = await Promise.all([
      resolveGscSite(ctx.workspaceId),
      resolveGa4Property(ctx.workspaceId),
      resolveOwnBrandId(ctx.workspaceId),
    ]);

    const base = { workspace_id: ctx.workspaceId, date_from, date_to };

    const [gscDaily, gscPages, gscQueries, ga4Kpis, aiKpis, pageCount] = await Promise.allSettled([
      siteUrl ? queryPipe('gsc_timeseries_totals', { ...base, site_url: siteUrl, granularity: 'day' }) : Promise.resolve(null),
      siteUrl ? queryPipe('gsc_page_metrics', { ...base, site_url: siteUrl, limit: 10 }) : Promise.resolve(null),
      siteUrl ? queryPipe('gsc_query_metrics', { ...base, site_url: siteUrl, limit: 10 }) : Promise.resolve(null),
      // Both need the comparison window: ga_kpis_totals REQUIRES it, and without it this read failed
      // on every call and GA4 was reported as not connected.
      propertyId ? queryPipe('ga_kpis_totals', { ...dates, workspace_id: ctx.workspaceId, property_id: propertyId }) : Promise.resolve(null),
      brandId ? queryPipe('ai_visibility_totals', { ...dates, workspace_id: ctx.workspaceId, brand_id: brandId }) : Promise.resolve(null),
      db.from('sitemap_urls').select('url', { count: 'exact', head: true }).eq('workspace_id', ctx.workspaceId).eq('is_active', true),
    ]);

    const settled = <T>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null);

    const daily = settled(gscDaily) as Row[] | null;
    const gsc = siteUrl && daily
      ? {
          site_url: siteUrl,
          totals: summarizeGscDaily(daily),
          top_pages: ((settled(gscPages) as Row[] | null) ?? []).slice(0, 10),
          top_queries: ((settled(gscQueries) as Row[] | null) ?? []).slice(0, 10),
        }
      : null;

    const ga4Rows = settled(ga4Kpis) as Row[] | null;
    const ga4 = propertyId && ga4Rows
      ? {
          property_id: propertyId,
          kpis: ga4Rows.find((r) => r.period === 'current') ?? null,
          previous_period: ga4Rows.find((r) => r.period === 'previous') ?? null,
        }
      : null;

    const aiRows = settled(aiKpis) as Row[] | null;
    const ai_visibility = brandId && aiRows ? { brand_id: brandId, totals: aiRows[0] ?? null } : null;

    const countRes = settled(pageCount) as { count: number | null } | null;
    const site = { pages: countRes?.count ?? null };

    const failed = [
      siteUrl && !daily ? 'gsc' : null,
      propertyId && !ga4Rows ? 'ga4' : null,
      brandId && !aiRows ? 'ai_visibility' : null,
    ].filter(Boolean);

    return {
      date_from, date_to, compared_with: `${period.prevFrom} to ${period.prevTo}`,
      gsc, ga4, ai_visibility, site,
      // Connected but unreadable is not the same as not connected, and must not be reported as such.
      ...(failed.length ? { read_failed: failed } : {}),
    };
  },
});
