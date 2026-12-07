/**
 * The Organic dashboard's first screen in one payload: the KPI cards, the daily chart and the first
 * table for one platform, cached whole under the workspace's 'organic' data version.
 * The overview route answers all of it in one request, and the client seeds the per-widget query
 * caches from it, so the widgets render without asking again. The per-widget routes stay for
 * everything past the first screen: another tab, a page, a sort, a weekly chart.
 */
import { withViewCache } from '@/lib/cache/redis-cache';
import { resolvePeriod, resolveSegmentParams } from '@/lib/gsc/dashboard';
import type { WorkspaceContext } from '@/lib/workspace-context';
import {
  bingDimension, bingKpis, bingSeries, combinedDimension, combinedKpis, combinedSeries, gaDimension, gaKpis, gaSeries,
  gscDimension, gscKpis, gscSeries, rawReader, type KpiMap,
} from './views';

export type OrganicPlatform = 'gsc' | 'ga4' | 'bing' | 'both';
export const ORGANIC_PLATFORMS: readonly OrganicPlatform[] = ['gsc', 'ga4', 'bing', 'both'];

export interface OverviewData {
  kpis: KpiMap;
  series: { series: Record<string, unknown>[]; granularity?: string };
  table: Record<string, unknown>;
}

/**
 * The first table each platform opens on, as the query string its widget route would receive. Must
 * match the client's defaults (DEFAULT_DIMENSION_VIEW / DEFAULT_GA_DIMENSION_VIEW and the first tab of
 * TABS_BY_PLATFORM) so the seeded cache entry is the one the table asks for.
 */
export function firstTableParams(platform: OrganicPlatform): Record<string, string> {
  if (platform === 'bing') return { dim: 'query' };
  if (platform === 'ga4') return { dimension: 'page', sort_metric: 'sessions', sort_dir: 'desc', limit: '25', offset: '0' };
  if (platform === 'both') return { dimension: 'page', sort_metric: 'clicks', sort_dir: 'desc', limit: '25', offset: '0' };
  return { dimension: 'query', sort_metric: 'clicks', trend: 'highest', sort_dir: 'desc', limit: '25', offset: '0' };
}

const withParams = (sp: URLSearchParams, extra: Record<string, string>) => {
  const next = new URLSearchParams(sp);
  for (const [k, v] of Object.entries(extra)) next.set(k, v);
  return next;
};

/** Whether the platform has a source to read at all. */
export function platformConnected(ctx: Pick<WorkspaceContext, 'gscSiteUrl' | 'gaPropertyId' | 'bingSiteUrl'>, platform: OrganicPlatform): boolean {
  if (platform === 'gsc') return !!ctx.gscSiteUrl;
  if (platform === 'ga4') return !!ctx.gaPropertyId;
  if (platform === 'bing') return !!ctx.bingSiteUrl;
  return !!(ctx.gscSiteUrl || ctx.gaPropertyId);
}

/** Everything the payload depends on, for the cache key: the filters as sent, and the resolved dates. */
function keyParams(ctx: WorkspaceContext, platform: OrganicPlatform, sp: URLSearchParams) {
  const filters: Record<string, string> = {};
  for (const [k, v] of sp) if (k !== 'workspace' && k !== 'platform') filters[k] = v;
  return { platform, site: ctx.gscSiteUrl, property: ctx.gaPropertyId, bing: ctx.bingSiteUrl, period: resolvePeriod(sp), filters };
}

async function compute(ctx: WorkspaceContext, platform: OrganicPlatform, sp: URLSearchParams): Promise<OverviewData> {
  const daily = withParams(sp, { granularity: 'day' });
  const table = withParams(sp, firstTableParams(platform));
  const read = rawReader;

  if (platform === 'gsc') {
    const ids = { workspaceId: ctx.workspaceId, siteUrl: ctx.gscSiteUrl! };
    const seg = await resolveSegmentParams(ctx.admin, ctx.workspaceId, sp);
    const [k, s, t] = await Promise.all([gscKpis(ids, sp, seg, read), gscSeries(ids, daily, seg, read), gscDimension(ids, table, seg, read)]);
    return { kpis: k.kpis, series: s, table: t };
  }
  if (platform === 'ga4') {
    const ids = { workspaceId: ctx.workspaceId, propertyId: ctx.gaPropertyId! };
    const [k, s, t] = await Promise.all([gaKpis(ids, sp, read), gaSeries(ids, daily, read), gaDimension(ids, table, read)]);
    return { kpis: k.kpis, series: s, table: t };
  }
  if (platform === 'bing') {
    const ids = { workspaceId: ctx.workspaceId, siteUrl: ctx.bingSiteUrl! };
    const [k, s, t] = await Promise.all([bingKpis(ids, sp, read), bingSeries(ids, daily, read), bingDimension(ids, table, read)]);
    return { kpis: k.kpis, series: s, table: t };
  }
  const ids = { workspaceId: ctx.workspaceId, siteUrl: ctx.gscSiteUrl, propertyId: ctx.gaPropertyId };
  const [k, s, t] = await Promise.all([combinedKpis(ids, sp, read), combinedSeries(ids, daily, read), combinedDimension(ids, table, read)]);
  return { kpis: { ...(k.gsc ?? {}), ...(k.ga ?? {}) }, series: s, table: t };
}

/** The platform's first screen, or null when it has nothing connected. */
export async function organicOverview(ctx: WorkspaceContext, platform: OrganicPlatform, sp: URLSearchParams): Promise<OverviewData | null> {
  if (!platformConnected(ctx, platform)) return null;
  return withViewCache<OverviewData>({
    workspaceId: ctx.workspaceId,
    domain: 'organic',
    view: 'organic-overview:v1',
    params: keyParams(ctx, platform, sp),
    // No rows yet usually means the first sync is still landing: keep that for seconds, not hours.
    isEmpty: (v) => !v.series.series.length,
    compute: () => compute(ctx, platform, sp),
  });
}
