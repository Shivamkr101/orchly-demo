import { publicEnv } from '@/lib/public-env';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { cachedQueryPipe as queryPipe } from '@/lib/tinybird/query';
import { authenticatePluginRequest, pluginAuthError } from '@/lib/wordpress/connection';
import { hasPlatformLogo, platformLogo, platformName } from '@/lib/platforms';
import { utcDaysAgo } from '@/lib/dates/utc';
import { route } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/plugins/wordpress/stats
 *
 * The numbers on the Orchly screen inside WordPress. Called server-side by the plugin as a signed
 * request, so nothing reaches a browser. The workspace comes from the signing key alone.
 *
 * Reads the same Tinybird pipes as the app's AI Traffic page (`/api/ai-traffic/analytics`, which needs
 * an Orchly session the plugin does not have), with the same change formula, so both show the same
 * numbers. `top_platforms` stays for plugins 4.0.0 and 4.0.1; newer builds read `platforms`, `others`
 * and `timeseries`.
 */

/** Seconds, not the 15-minute pipe default: the plugin loads these live. */
const STATS_CACHE_SECONDS = 60;

/** Platforms shown as their own card; the rest are summed into Others. */
const TOP_PLATFORMS = 8;

const DAYS = 30;


/** The AI Traffic page's formula: a platform new this period reads +100%, not "no change". */
const change = (cur: number, prev: number) => (prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : cur > 0 ? 100 : 0);

export const GET = route({ access: 'public' }, async ({ req: request }) => {
  const admin = getSupabaseAdmin();
  const auth = await authenticatePluginRequest(admin, request, '');
  if (!auth.ok) return NextResponse.json({ error: pluginAuthError(auth.reason) }, { status: 401 });
  const workspaceId = auth.plugin.workspaceId;

  const range = { date_from: utcDaysAgo(DAYS - 1), date_to: utcDaysAgo(0), prev_date_from: utcDaysAgo(DAYS * 2 - 1), prev_date_to: utcDaysAgo(DAYS) };
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();

  const publishCount = (action: 'create' | 'update') =>
    admin
      .from('cms_publish_logs')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('platform', 'wordpress')
      .eq('action', action)
      .eq('success', true)
      .gte('created_at', since)
      .then((r) => r.count ?? 0, () => 0);

  const [kpis, platforms, series, published, updated, openIssues, workspace] = await Promise.all([
    queryPipe<{ period: string; bot_visits?: number; human_visits?: number }>(
      'ai_traffic_kpis', { workspace_id: workspaceId, ...range }, STATS_CACHE_SECONDS,
    ).catch(() => null),
    queryPipe<{ dim: string; bot: number; human: number; total: number; p_bot?: number; p_human?: number }>(
      'ai_traffic_dimension', { workspace_id: workspaceId, dimension: 'platform', limit: 100, ...range }, STATS_CACHE_SECONDS,
    ).catch(() => null),
    queryPipe<{ date: string; bot_visits?: number; human_visits?: number }>(
      'ai_traffic_timeseries', { workspace_id: workspaceId, date_from: range.date_from, date_to: range.date_to }, STATS_CACHE_SECONDS,
    ).catch(() => null),
    publishCount('create'),
    publishCount('update'),
    admin
      .from('site_health_issues')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('state', 'open')
      .then((r) => (r.error ? null : r.count ?? 0), () => null),
    admin.from('workspaces').select('slug').eq('id', workspaceId).maybeSingle().then((r) => r.data as { slug: string } | null, () => null),
  ]);

  const cur = kpis?.find((r) => r.period === 'current');
  const prev = kpis?.find((r) => r.period === 'previous');
  const origin = (publicEnv().appUrl || request.nextUrl.origin).replace(/\/+$/, '');
  const base = workspace?.slug ? `${origin}/${workspace.slug}` : origin;

  const ranked = (platforms ?? []).filter((p) => p.dim && p.total > 0).sort((a, b) => b.total - a.total);
  const top = ranked.slice(0, TOP_PLATFORMS);
  const rest = ranked.slice(TOP_PLATFORMS);
  const byDate = new Map((series ?? []).map((r) => [String(r.date).slice(0, 10), r]));

  return NextResponse.json({
    ai_traffic: kpis
      ? {
          days: DAYS,
          crawler_visits: { total: cur?.bot_visits ?? 0, change_pct: change(cur?.bot_visits ?? 0, prev?.bot_visits ?? 0) },
          referral_visits: { total: cur?.human_visits ?? 0, change_pct: change(cur?.human_visits ?? 0, prev?.human_visits ?? 0) },
          top_platforms: top.map((p) => ({ platform: p.dim, name: platformName(p.dim), crawler: p.bot, referral: p.human })),
          platforms: top.map((p) => ({
            platform: p.dim,
            name: platformName(p.dim),
            logo: hasPlatformLogo(p.dim) ? `${origin}${encodeURI(platformLogo(p.dim))}` : null,
            bot: p.bot,
            human: p.human,
            bot_change_pct: change(p.bot, p.p_bot ?? 0),
            human_change_pct: change(p.human, p.p_human ?? 0),
          })),
          others: rest.length
            ? { platforms: rest.length, bot: rest.reduce((s, p) => s + p.bot, 0), human: rest.reduce((s, p) => s + p.human, 0) }
            : null,
          timeseries: Array.from({ length: DAYS }, (_, i) => {
            const date = utcDaysAgo(DAYS - 1 - i);
            const row = byDate.get(date);
            return { date, bot: row?.bot_visits ?? 0, human: row?.human_visits ?? 0 };
          }),
        }
      : null,
    publishing: { published, updated },
    site_health: openIssues === null ? null : { open_issues: openIssues },
    links: { ai_traffic: `${base}/ai-traffic`, site_health: `${base}/site-health`, documents: `${base}/documents` },
  });
});
