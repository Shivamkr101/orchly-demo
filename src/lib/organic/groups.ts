/**
 * The Organic "group by" tables: one row per topic cluster (GSC keywords) or content group (page
 * rules), for Search Console, GA4 and both side by side.
 * Each platform is ONE pipe call that evaluates every group in a single scan (gsc_group_kpis,
 * ga_group_kpis), instead of one aggregate per group. The whole table is cached under the 'organic'
 * data version; the group definitions are part of the key, so an edit in settings shows at once.
 */
import { withViewCache } from '@/lib/cache/redis-cache';
import { parseFilters, resolvePeriod } from '@/lib/gsc/dashboard';
import { parseGaFilters } from '@/lib/ga4/dashboard';
import { clustersAsGroups, groupDefsParam, loadSegmentDefs, usableGroups, type GroupRule } from '@/lib/gsc/segments';
import type { PipeParams } from '@/lib/tinybird/query';
import { parseCombinedFilters } from './combined';
import { pctChange, rawReader, type PipeReader } from './views';
import type { Db } from '@/lib/supabase/db';

interface Group { id: string; name: string; match: 'all' | 'any'; rules: GroupRule[] }

interface GscGroupRow {
  g: number; n_cur: number; n_prev: number
  clicks: number; impressions: number; ctr: number; position: number
  clicks_prev: number; impressions_prev: number; ctr_prev: number; position_prev: number
}
interface GaGroupRow {
  g: number; n_cur: number; n_prev: number
  sessions: number; users: number; views: number; conversions: number; revenue: number
  sessions_prev: number; users_prev: number; views_prev: number; conversions_prev: number; revenue_prev: number
}

/** Index a pipe's rows by 1-based group number. */
const byGroup = <R extends { g: number }>(rows: R[]) => new Map(rows.map((r) => [Number(r.g), r]));
const n = (v: unknown) => Number(v ?? 0);
/** What the table sees of a group definition; also the part of the cache key that follows an edit. */
const keyOf = (groups: Group[]) => groups.map((g) => [g.id, g.name, g.match, g.rules.map((r) => [r.op, r.value])]);

function readGsc(read: PipeReader, ws: string, site: string, sp: URLSearchParams, field: 'query' | 'page', groups: Group[], base: PipeParams) {
  if (!groups.length) return Promise.resolve([] as GscGroupRow[]);
  return read<GscGroupRow>('gsc_group_kpis', {
    workspace_id: ws, site_url: site, ...resolvePeriod(sp), field, ...groupDefsParam(groups), ...base,
  });
}

function readGa(read: PipeReader, ws: string, property: string, sp: URLSearchParams, groups: Group[], base: PipeParams) {
  if (!groups.length) return Promise.resolve([] as GaGroupRow[]);
  return read<GaGroupRow>('ga_group_kpis', {
    workspace_id: ws, property_id: property, ...resolvePeriod(sp), ...groupDefsParam(groups), ...base,
  });
}

/** Search Console, by topic cluster (keywords) or content group (pages). */
export async function gscGroupTable(
  ids: { workspaceId: string; siteUrl: string; admin: Db },
  sp: URLSearchParams,
  by: 'cluster' | 'group',
  read: PipeReader = rawReader,
) {
  const defs = await loadSegmentDefs(ids.admin, ids.workspaceId);
  const groups: Group[] = by === 'cluster' ? clustersAsGroups(defs.clusters) : usableGroups(defs.groups);
  // Country, device and text filters apply; the bar's single-segment selectors are the grouping itself.
  const { params: base } = parseFilters(sp);
  const period = resolvePeriod(sp);
  return withViewCache({
    workspaceId: ids.workspaceId,
    domain: 'organic',
    view: 'organic-gsc-group:v1',
    params: { site: ids.siteUrl, period, base, by, groups: JSON.stringify(keyOf(groups)) },
    isEmpty: (v) => !v.rows.length,
    compute: async () => {
      const got = byGroup(await readGsc(read, ids.workspaceId, ids.siteUrl, sp, by === 'cluster' ? 'query' : 'page', groups, base));
      const rows = groups.map((g, i) => {
        const r = got.get(i + 1);
        return {
          id: g.id,
          name: g.name,
          clicks: n(r?.clicks), impressions: n(r?.impressions), ctr: n(r?.ctr), position: n(r?.position),
          clicks_change: pctChange(n(r?.clicks), n(r?.clicks_prev)),
          impressions_change: pctChange(n(r?.impressions), n(r?.impressions_prev)),
          ctr_change: pctChange(n(r?.ctr), n(r?.ctr_prev)),
          position_change: pctChange(n(r?.position_prev), n(r?.position)), // lower is better
        };
      });
      rows.sort((a, b) => b.clicks - a.clicks);
      return { by, rows };
    },
  });
}

/** GA4, by content group. Content groups are page rules, so they apply to GA4 pages as to GSC pages. */
export async function gaGroupTable(
  ids: { workspaceId: string; propertyId: string; admin: Db },
  sp: URLSearchParams,
  read: PipeReader = rawReader,
) {
  const defs = await loadSegmentDefs(ids.admin, ids.workspaceId);
  const groups: Group[] = usableGroups(defs.groups);
  // Country/device/channel/source still apply; page predicates are replaced by the grouping.
  const { page_eq: _pe, page_contains: _pc, ...base } = parseGaFilters(sp).params;
  const period = resolvePeriod(sp);
  return withViewCache({
    workspaceId: ids.workspaceId,
    domain: 'organic',
    view: 'organic-ga-group:v1',
    params: { property: ids.propertyId, period, base, groups: JSON.stringify(keyOf(groups)) },
    isEmpty: (v) => !v.rows.length,
    compute: async () => {
      const got = byGroup(await readGa(read, ids.workspaceId, ids.propertyId, sp, groups, base));
      const rows = groups.map((g, i) => {
        const r = got.get(i + 1);
        return {
          id: g.id, name: g.name,
          sessions: n(r?.sessions), users: n(r?.users), views: n(r?.views), conversions: n(r?.conversions), revenue: n(r?.revenue),
          sessions_change: pctChange(n(r?.sessions), n(r?.sessions_prev)),
          users_change: pctChange(n(r?.users), n(r?.users_prev)),
          views_change: pctChange(n(r?.views), n(r?.views_prev)),
          conversions_change: pctChange(n(r?.conversions), n(r?.conversions_prev)),
          revenue_change: pctChange(n(r?.revenue), n(r?.revenue_prev)),
        };
      });
      rows.sort((a, b) => b.sessions - a.sessions);
      return { by: 'group' as const, rows };
    },
  });
}

/**
 * Both platforms per content group, side by side: two pipe calls in parallel, whatever the number of
 * groups. A platform with no rows in the current period shows as null (a dash), not zero, and a change
 * needs rows in both periods.
 */
export async function combinedGroupTable(
  ids: { workspaceId: string; siteUrl: string | null; propertyId: string | null; admin: Db },
  sp: URLSearchParams,
  read: PipeReader = rawReader,
) {
  const defs = await loadSegmentDefs(ids.admin, ids.workspaceId);
  const groups: Group[] = usableGroups(defs.groups);
  const { country, device, channel, sourceIn, sourceEq, sourceContains } = parseCombinedFilters(sp);
  const gscBase: PipeParams = { ...(country.length ? { country } : {}), ...(device.length ? { device } : {}) };
  const gaBase: PipeParams = {
    ...gscBase,
    ...(channel.length ? { channel } : {}), ...(sourceIn.length ? { source_in: sourceIn } : {}),
    ...(sourceEq ? { source_eq: sourceEq } : {}), ...(sourceContains ? { source_contains: sourceContains } : {}),
  };
  const period = resolvePeriod(sp);
  return withViewCache({
    workspaceId: ids.workspaceId,
    domain: 'organic',
    view: 'organic-combined-group:v1',
    params: { site: ids.siteUrl, property: ids.propertyId, period, gscBase, gaBase, groups: JSON.stringify(keyOf(groups)) },
    isEmpty: (v) => !v.rows.length,
    compute: async () => {
      const [gsc, ga] = await Promise.all([
        ids.siteUrl ? readGsc(read, ids.workspaceId, ids.siteUrl, sp, 'page', groups, gscBase).then(byGroup) : Promise.resolve(new Map<number, GscGroupRow>()),
        ids.propertyId ? readGa(read, ids.workspaceId, ids.propertyId, sp, groups, gaBase).then(byGroup) : Promise.resolve(new Map<number, GaGroupRow>()),
      ]);
      const rows = groups.map((g, i) => {
        const s = gsc.get(i + 1);
        const a = ga.get(i + 1);
        const sCur = s && n(s.n_cur) > 0 ? s : null;
        const aCur = a && n(a.n_cur) > 0 ? a : null;
        const sBoth = sCur && n(s!.n_prev) > 0;
        const aBoth = aCur && n(a!.n_prev) > 0;
        return {
          id: g.id, name: g.name,
          clicks: sCur ? n(sCur.clicks) : null, impressions: sCur ? n(sCur.impressions) : null,
          ctr: sCur ? n(sCur.ctr) : null, position: sCur ? n(sCur.position) : null,
          sessions: aCur ? n(aCur.sessions) : null, users: aCur ? n(aCur.users) : null,
          conversions: aCur ? n(aCur.conversions) : null, revenue: aCur ? n(aCur.revenue) : null,
          clicks_change: sBoth ? pctChange(n(s!.clicks), n(s!.clicks_prev)) : null,
          impressions_change: sBoth ? pctChange(n(s!.impressions), n(s!.impressions_prev)) : null,
          ctr_change: sBoth ? pctChange(n(s!.ctr), n(s!.ctr_prev)) : null,
          position_change: sBoth ? pctChange(n(s!.position_prev), n(s!.position)) : null,
          sessions_change: aBoth ? pctChange(n(a!.sessions), n(a!.sessions_prev)) : null,
          users_change: aBoth ? pctChange(n(a!.users), n(a!.users_prev)) : null,
          conversions_change: aBoth ? pctChange(n(a!.conversions), n(a!.conversions_prev)) : null,
          revenue_change: aBoth ? pctChange(n(a!.revenue), n(a!.revenue_prev)) : null,
        };
      });
      rows.sort((x, y) => (y.clicks ?? 0) - (x.clicks ?? 0) || (y.sessions ?? 0) - (x.sessions ?? 0));
      return { rows };
    },
  });
}
