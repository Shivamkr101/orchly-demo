/**
 * The optional sections of a shared report: organic search (Search Console) and social listening.
 * Each is null when its section is off, and a failed read leaves it null rather than failing the
 * whole report.
 */
import type { Db } from '@/lib/supabase/db';
import { getSiteDaily, getPageMetrics, getQueryMetrics } from '@/lib/gsc/read';
import type { OrganicData, SocialListeningData } from '../report-data';
import type { ReportContext } from './context';

export async function organicSection(db: Db, ctx: ReportContext): Promise<OrganicData | null> {
  try {
    // The workspace's Search Console site, else the brand domain.
    const { data: gscSite } = await db
      .from('gsc_site_configs')
      .select('site_url')
      .eq('workspace_id', ctx.workspaceId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    const siteUrl = gscSite?.site_url || (ctx.primaryBrandDomain ? `https://${ctx.primaryBrandDomain}` : null);
    if (!siteUrl) return null;

    const range = { workspaceId: ctx.workspaceId, siteUrl, dateFrom: ctx.startDate, dateTo: ctx.endDate };
    const [daily, pages, keywords] = await Promise.all([
      getSiteDaily(db, range),
      getPageMetrics(db, { ...range, limit: 10 }),
      getQueryMetrics(db, { ...range, limit: 10 }),
    ]);
    const totalClicks = daily.reduce((s, d) => s + (d.total_clicks || 0), 0);
    const totalImpressions = daily.reduce((s, d) => s + (d.total_impressions || 0), 0);
    const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
    const avgPosition = daily.length > 0 ? daily.reduce((s, d) => s + (d.avg_position || 0), 0) / daily.length : 0;
    return {
      summary: {
        totalClicks,
        totalImpressions,
        avgCtr: parseFloat((avgCtr * 100).toFixed(1)),
        avgPosition: parseFloat(avgPosition.toFixed(1)),
      },
      dailyMetrics: daily,
      topPages: pages.map((p) => ({ page_url: p.page_url, total_clicks: p.clicks, total_impressions: p.impressions, avg_ctr: p.ctr, avg_position: p.position })),
      topKeywords: keywords.map((k) => ({ query: k.query, total_clicks: k.clicks, total_impressions: k.impressions, avg_ctr: k.ctr, avg_position: k.position })),
    };
  } catch (e) {
    await ctx.log.error('shared report: organic section failed', e);
    return null;
  }
}

export async function socialSection(db: Db, ctx: ReportContext): Promise<SocialListeningData | null> {
  try {
    const { data: mentions, count } = await db
      .from('social_listening_thread_mentions')
      .select(`
        id, mention_type, sentiment, sentiment_score, discovered_at,
        social_listening_threads!inner (platform, title, url, author, subreddit, score, num_comments, created_at_source)
      `, { count: 'exact' })
      .eq('workspace_id', ctx.workspaceId)
      .gte('discovered_at', ctx.startISO)
      .lte('discovered_at', ctx.endISO)
      .order('discovered_at', { ascending: false })
      .limit(100);

    let positive = 0, negative = 0, neutral = 0;
    const mentionTypeBreakdown: Record<string, number> = {};
    const platformBreakdown: Record<string, number> = {};
    for (const m of mentions ?? []) {
      if (m.sentiment === 'positive') positive++;
      else if (m.sentiment === 'negative') negative++;
      else neutral++;
      mentionTypeBreakdown[m.mention_type] = (mentionTypeBreakdown[m.mention_type] || 0) + 1;
      const platform = m.social_listening_threads?.platform || 'unknown';
      platformBreakdown[platform] = (platformBreakdown[platform] || 0) + 1;
    }

    const topMentions = (mentions ?? [])
      .sort((a, b) => (b.social_listening_threads?.score || 0) - (a.social_listening_threads?.score || 0))
      .slice(0, 10)
      .map((m) => {
        const t = m.social_listening_threads;
        return {
          title: t?.title || '',
          url: t?.url || '',
          platform: t?.platform || '',
          subreddit: t?.subreddit || '',
          author: t?.author || '',
          score: t?.score || 0,
          numComments: t?.num_comments || 0,
          sentiment: m.sentiment,
          mentionType: m.mention_type,
          createdAt: t?.created_at_source,
        };
      });

    return {
      summary: { totalMentions: count || 0, positive, negative, neutral },
      mentionTypeBreakdown,
      platformBreakdown,
      topMentions,
    };
  } catch (e) {
    await ctx.log.error('shared report: social listening section failed', e);
    return null;
  }
}
