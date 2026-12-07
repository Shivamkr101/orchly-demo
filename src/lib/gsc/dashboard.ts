/**
 * Server helpers for the GSC dashboard API routes: workspace resolution, primary-site lookup, filter
 * parsing, period math, and facts-vs-totals pipe selection. Routes stay thin.
 *
 * Security: workspace_id passed to Tinybird is ALWAYS the authenticated workspace, never trusted from
 * the client, so a tenant can't read another workspace's data.
 */
import { NextRequest } from 'next/server';
import {
  authenticatedUserId, getWorkspaceContext, shouldRecheck, type WorkspaceContext, type WorkspaceContextResult,
} from '@/lib/workspace-context';
import { loadSegmentDefs, segmentParams, wantsSegments } from './segments';
import { utcDay } from '@/lib/dates/utc';
import { RouteError } from '@/lib/route/error';
import type { Db } from '@/lib/supabase/db';

/*
 * Every resolver below is a thin wrapper over getWorkspaceContext (src/lib/workspace-context.ts):
 * local JWT verification, then membership + the workspace's context from Redis in one round trip,
 * Postgres only on a miss. The return contracts are unchanged; `ctx` is added so a route can read
 * brands, topics, sites and the plan without another lookup.
 */

export type WorkspaceResult =
  | { error: string; status: number }
  | { workspaceId: string; userId: string; admin: Db; ctx: WorkspaceContext };

export function toResult(ctx: WorkspaceContextResult): WorkspaceResult {
  if ('error' in ctx) return ctx;
  return { workspaceId: ctx.workspaceId, userId: ctx.userId, admin: ctx.admin, ctx };
}

/** Authenticate + resolve the workspace (?workspace=slug) + verify membership. No GSC site required. */
export async function resolveWorkspace(request: NextRequest): Promise<WorkspaceResult> {
  const slug = request.nextUrl.searchParams.get('workspace');
  if (!slug) {
    // Unauthenticated callers still get 401 first, as before.
    if (!(await authenticatedUserId())) return { error: 'Unauthorized', status: 401 };
    return { error: 'Workspace slug required', status: 400 };
  }
  return toResult(await getWorkspaceContext({ slug }));
}

/**
 * Same contract as resolveWorkspace for routes that already parsed their own workspace
 * reference (an id, or a slug under a nonstandard param name).
 */
async function resolveByColumn(column: 'id' | 'slug', value: string | null): Promise<WorkspaceResult> {
  if (!value) return { error: `workspace ${column} required`, status: 400 };
  return toResult(await getWorkspaceContext(column === 'id' ? { id: value } : { slug: value }));
}

export const resolveWorkspaceById = (workspaceId: string | null) => resolveByColumn('id', workspaceId);
export const resolveWorkspaceBySlug = (slug: string | null) => resolveByColumn('slug', slug);

/**
 * The workspace context rebuilt from Postgres. A cached "not connected" may predate a connection made
 * in the browser, which cannot retire the cache, so a negative is re-checked before it becomes a 404.
 */
export async function refreshContext(ws: WorkspaceContext): Promise<WorkspaceContext> {
  const fresh = await getWorkspaceContext({ id: ws.workspaceId }, { refresh: true });
  if ('error' in fresh) throw new RouteError(fresh.status, fresh.error);
  return fresh;
}

/** The GSC site a dashboard read is for: ?site_url= if the workspace owns it, else its primary site. */
export async function gscSite(ws: WorkspaceContext, sp: URLSearchParams): Promise<string> {
  const override = sp.get('site_url');
  if (override) {
    // The override reaches Tinybird as a filter, so an unchecked value would read another tenant's
    // site (or smuggle SQL into a slice condition).
    if (override !== ws.gscSiteUrl) {
      const { data: owned } = await ws.admin
        .from('gsc_site_configs')
        .select('site_url')
        .eq('workspace_id', ws.workspaceId)
        .eq('site_url', override)
        .limit(1)
        .maybeSingle();
      if (!owned) throw new RouteError(404, 'Google Search Console site not found');
    }
    return override;
  }
  const site = ws.gscSiteUrl ?? (shouldRecheck(ws) ? (await refreshContext(ws)).gscSiteUrl : null);
  if (!site) throw new RouteError(404, 'No Google Search Console site configured');
  return site;
}

const GSC_LAG_DAYS = 2;

function rangeToDays(range: string): number {
  const m = range.match(/^(\d+)([dm])$/);
  if (!m) return 28;
  const n = parseInt(m[1], 10);
  return m[2] === 'm' ? n * 30 : n;
}

export interface Period {
  date_from: string;
  date_to: string;
  prev_date_from: string;
  prev_date_to: string;
}


/** Compute current + previous (equal-length, immediately preceding) period from ?range= or ?date_from/?date_to. */
export function resolvePeriod(sp: URLSearchParams): Period {
  const explicitFrom = sp.get('date_from');
  const explicitTo = sp.get('date_to');

  let to: Date;
  let from: Date;
  if (explicitFrom && explicitTo) {
    from = new Date(explicitFrom + 'T00:00:00Z');
    to = new Date(explicitTo + 'T00:00:00Z');
  } else {
    to = new Date();
    to.setUTCDate(to.getUTCDate() - GSC_LAG_DAYS);
    const days = rangeToDays(sp.get('range') ?? '28d');
    from = new Date(to);
    from.setUTCDate(from.getUTCDate() - (days - 1));
  }

  const lengthDays = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const prevTo = new Date(from);
  prevTo.setUTCDate(prevTo.getUTCDate() - 1);
  const prevFrom = new Date(prevTo);
  prevFrom.setUTCDate(prevFrom.getUTCDate() - (lengthDays - 1));

  return { date_from: utcDay(from), date_to: utcDay(to), prev_date_from: utcDay(prevFrom), prev_date_to: utcDay(prevTo) };
}

const TEXT_FILTER_KEYS = [
  'query_contains', 'query_not_contains', 'query_eq', 'query_not_eq',
  'page_contains', 'page_not_contains', 'page_eq', 'page_not_eq',
];

export type PipeParams = Record<string, string | number | string[] | undefined>;

/**
 * Resolve segment selections (?branded=branded|non_branded, ?cluster_id=, ?group_id=) into pipe params,
 * from the workspace's definitions (cached, see ./segments) so the client can't tamper. `active` true
 * means a query/page predicate is in play, so the caller must use the facts pipes (totals has no
 * query/page columns). No segment selected costs nothing: the definitions are not even read.
 */
export async function resolveSegmentParams(
  admin: Db,
  workspaceId: string,
  sp: URLSearchParams,
): Promise<{ params: PipeParams; active: boolean }> {
  if (!wantsSegments(sp)) return { params: {}, active: false };
  return segmentParams(await loadSegmentDefs(admin, workspaceId), sp);
}

/** Parse the shared filter set from the query string into pipe params. */
export function parseFilters(sp: URLSearchParams): { params: PipeParams; hasTextFilter: boolean } {
  const params: PipeParams = {};
  const country = sp.get('country');
  const device = sp.get('device');
  if (country) params.country = country.split(',').filter(Boolean);
  if (device) params.device = device.split(',').filter(Boolean);

  let hasTextFilter = false;
  // Quick filters: "keyword contains any of these words", '|'-separated since a word may hold a comma.
  const anyWords = sp.get('kw_any');
  if (anyWords) {
    const words = anyWords.split('|').map((w) => w.toLowerCase()).filter((w) => w.trim());
    if (words.length) { params.query_contains_any = words; hasTextFilter = true; }
  }
  for (const k of TEXT_FILTER_KEYS) {
    const v = sp.get(k);
    if (v) {
      params[k] = v;
      hasTextFilter = true;
    }
  }
  return { params, hasTextFilter };
}
