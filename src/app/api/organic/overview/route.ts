import { NextRequest } from 'next/server';
import { resolveWorkspace, toResult } from '@/lib/gsc/dashboard';
import { getWorkspaceContext, shouldRecheck } from '@/lib/workspace-context';
import { readOrganicStatus } from '@/lib/organic/status';
import { ORGANIC_PLATFORMS, organicOverview, platformConnected, type OrganicPlatform } from '@/lib/organic/overview';
import { serverTiming } from '@/lib/perf/server-timing';
import { log } from '@/lib/log';
import { organicWidgets, parseWidgets } from '@/lib/organic/widgets';
import { gscBrandSplit, readOrganicSettings } from '@/lib/organic/settings-read';

export const dynamic = 'force-dynamic';

/**
 * GET /api/organic/overview?workspace=<slug>&platform=gsc|ga4|bing|both&<filters>
 *
 * The Organic dashboard's first screen in one request: connection status, KPI cards, the daily chart
 * and the platform's first table. Status is read live (one parallel Postgres round trip, so a new
 * connection shows at once); the data is cached whole (lib/organic/overview). Not browser-cached,
 * because it carries that live status.
 *
 * A platform with nothing connected answers 200 with its status and `data: null`, so the page can show
 * the Connect state from this one response. If the data read fails the status still comes back, with
 * `error`, and the dashboard falls back to its per-widget routes.
 */
export async function GET(request: NextRequest) {
  const t = serverTiming();
  let ws = await t.time('ctx', resolveWorkspace(request));
  if ('error' in ws) {
    // Same contract as /api/organic/status: an unknown workspace reads as "nothing connected".
    if (ws.status === 404) return t.json({ status: { gsc: false, ga4: false, bing: false }, data: null });
    return t.json({ error: ws.error }, { status: ws.status });
  }
  const p = request.nextUrl.searchParams.get('platform') as OrganicPlatform | null;
  const platform: OrganicPlatform = p && ORGANIC_PLATFORMS.includes(p) ? p : 'gsc';

  // A cached "not connected" may predate a connection made in the browser: re-check once a minute.
  if (!platformConnected(ws.ctx, platform) && shouldRecheck(ws.ctx)) {
    ws = toResult(await t.time('ctx', getWorkspaceContext({ id: ws.workspaceId }, { refresh: true })));
    if ('error' in ws) return t.json({ error: ws.error }, { status: ws.status });
  }
  const ctx = ws.ctx;

  // The cards' reads, if the page listed them (?w=), answered alongside: lib/organic/widgets.
  const sp = request.nextUrl.searchParams;
  const widgetReqs = parseWidgets(sp.get('w'));
  const screen = new URLSearchParams(sp);
  screen.delete('w');

  // Search Console's segment settings and brand split ride along where those cards show.
  const gscCards = !!widgetReqs.length && (platform === 'gsc' || platform === 'both') && !!ctx.gscSiteUrl
  const settingsP = gscCards ? t.time('settings', readOrganicSettings(ctx.admin, ctx.workspaceId)).catch(() => null) : Promise.resolve(null)
  const brandP = gscCards
    ? t.time('brand', gscBrandSplit({ workspaceId: ctx.workspaceId, siteUrl: ctx.gscSiteUrl!, admin: ctx.admin }, screen)).catch(() => null)
    : Promise.resolve(null)

  const [status, data, widgets, settings, brandSplit] = await Promise.all([
    t.time('status', readOrganicStatus(ctx.admin, ctx.workspaceId)),
    t.time('view', organicOverview(ctx, platform, screen)).then(
      (d) => ({ ok: true as const, d }),
      (e) => {
        log.error('Organic overview failed', e, { route: 'organic/overview', workspace_id: ctx.workspaceId });
        return { ok: false as const, d: null };
      },
    ),
    widgetReqs.length && platformConnected(ctx, platform)
      ? t.time('widgets', organicWidgets(ctx, widgetReqs)).catch((e) => {
        log.error('Organic overview widgets failed', e, { route: 'organic/overview', workspace_id: ctx.workspaceId });
        return [] as unknown[];
      })
      : Promise.resolve([] as unknown[]),
    settingsP,
    brandP,
  ]);
  return t.json({ platform, status, data: data.d, widgets, settings, brandSplit, ...(data.ok ? {} : { error: 'Could not load the dashboard numbers.' }) });
}
