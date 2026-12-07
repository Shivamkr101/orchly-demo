/**
 * The Organic dashboard's dozen card reads in one request: separately, each pays a browser round trip
 * and a context check that cost more than its Tinybird query (16-105ms). The page sends [route path,
 * query string] pairs and this runs the same functions those routes call, so each answer seeds the
 * card's own cache key. A card whose read fails comes back null and asks its route itself.
 */
import { withViewCache } from '@/lib/cache/redis-cache';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';
import { resolveSegmentParams } from '@/lib/gsc/dashboard';
import type { WorkspaceContext } from '@/lib/workspace-context';
import { combinedGroupTable, gaGroupTable, gscGroupTable } from './groups';
import { bingDimension, cachedReader, combinedDimension, gaDimension, gaEvents, gscDimension } from './views';

export type WidgetRequest = [path: string, params: Record<string, string>];
const WIDGET_MAX = 16;

type Handler = (ctx: WorkspaceContext, sp: URLSearchParams) => Promise<unknown>;

const errorless = (body: unknown) => (body && typeof body === 'object' && 'error' in body ? null : body);

const HANDLERS: Record<string, Handler> = {
  '/api/organic/gsc/dimension': async (ctx, sp) => {
    if (!ctx.gscSiteUrl) return null;
    const seg = await resolveSegmentParams(ctx.admin, ctx.workspaceId, sp);
    return errorless(await gscDimension({ workspaceId: ctx.workspaceId, siteUrl: ctx.gscSiteUrl }, sp, seg, cachedReader));
  },
  '/api/organic/gsc/group': async (ctx, sp) => {
    const by = sp.get('by');
    if (!ctx.gscSiteUrl || (by !== 'cluster' && by !== 'group')) return null;
    return gscGroupTable({ workspaceId: ctx.workspaceId, siteUrl: ctx.gscSiteUrl, admin: ctx.admin }, sp, by, cachedReader);
  },
  '/api/analytics/ga/dimension': async (ctx, sp) =>
    ctx.gaPropertyId ? errorless(await gaDimension({ workspaceId: ctx.workspaceId, propertyId: ctx.gaPropertyId }, sp, cachedReader)) : null,
  '/api/analytics/ga/events': async (ctx, sp) =>
    ctx.gaPropertyId ? gaEvents({ workspaceId: ctx.workspaceId, propertyId: ctx.gaPropertyId }, sp, cachedReader) : null,
  '/api/analytics/ga/group': async (ctx, sp) =>
    ctx.gaPropertyId ? gaGroupTable({ workspaceId: ctx.workspaceId, propertyId: ctx.gaPropertyId, admin: ctx.admin }, sp, cachedReader) : null,
  '/api/organic/combined/dimension': async (ctx, sp) =>
    errorless(await combinedDimension({ workspaceId: ctx.workspaceId, siteUrl: ctx.gscSiteUrl ?? null, propertyId: ctx.gaPropertyId ?? null }, sp, cachedReader)),
  '/api/organic/combined/group': async (ctx, sp) =>
    combinedGroupTable({ workspaceId: ctx.workspaceId, siteUrl: ctx.gscSiteUrl ?? null, propertyId: ctx.gaPropertyId ?? null, admin: ctx.admin }, sp, cachedReader),
  '/api/organic/bing/dimension': async (ctx, sp) =>
    ctx.bingSiteUrl ? bingDimension({ workspaceId: ctx.workspaceId, siteUrl: ctx.bingSiteUrl }, sp, cachedReader) : null,
};

/** The `w` param: a JSON list of [path, params], only known paths and string params, at most WIDGET_MAX. */
export function parseWidgets(raw: string | null): WidgetRequest[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.slice(0, WIDGET_MAX).filter((w): w is WidgetRequest =>
      Array.isArray(w) && typeof w[0] === 'string' && !!HANDLERS[w[0]] && !!w[1] && typeof w[1] === 'object'
      && Object.values(w[1]).every((v) => typeof v === 'string'));
  } catch {
    return [];
  }
}

/** Each requested card's answer, in order; null where it could not be read. */
export async function organicWidgets(ctx: WorkspaceContext, widgets: WidgetRequest[]): Promise<(unknown | null)[]> {
  if (!widgets.length) return [];
  return withViewCache<(unknown | null)[]>({
    workspaceId: ctx.workspaceId,
    domain: 'organic',
    view: 'organic-widgets:v1',
    params: { site: ctx.gscSiteUrl, property: ctx.gaPropertyId, bing: ctx.bingSiteUrl, widgets },
    // A card left empty by a failed read must not stand for the cache's lifetime.
    isEmpty: (v) => v.some((x) => x === null),
    compute: () => Promise.all(widgets.map(async ([path, params]) => {
      try {
        // The workspace comes from the context, never from the card's params.
        const { workspace: _w, ...rest } = params;
        return await HANDLERS[path](ctx, new URLSearchParams(rest));
      } catch (e) {
        log.warn('Organic widget failed', { workspace_id: ctx.workspaceId, widget: path, err: errorMessage(e) });
        return null;
      }
    })),
  });
}
