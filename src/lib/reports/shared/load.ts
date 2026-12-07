/**
 * Everything a shared report shows, for its public link. The report is read with the service role,
 * since the viewer has no session; the share token (checked in findSharedReport) is the credential.
 */
import type { Db } from '@/lib/supabase/db';
import { log } from '@/lib/log';
import { getWorkspaceAnalytics } from '@/lib/ai-visibility/tinybird-analytics';
import type { ReportData } from '../report-data';
import type { ReportContext } from './context';
import { SharedReportError, reportRange, type SharedReportRow } from './find';
import { citationMetrics, loadCitations, platformCitations } from './citations';
import { leaderboardOf, platformsOf, sentimentOf, standingOf, topDomainsOf, topicsOf, trendsOf } from './visibility';
import { promptResults, queryCoverage, queryPerformance } from './queries';
import { recommendationsOf } from './recommendations';
import { organicSection, socialSection } from './sections';

/**
 * The report's protagonist and range. A prospecting deck names an override brand, which then stands
 * in for the workspace's own brand everywhere: identity, brand-scoped reads and the bundle.
 */
async function contextOf(db: Db, report: SharedReportRow): Promise<ReportContext & { overrideBrandId: string | null }> {
  const { startDate, endDate } = reportRange(report);
  const [profile, competitors, override] = await Promise.all([
    db.from('brand_profiles').select('brand_name, brand_url').eq('workspace_id', report.workspace_id).single(),
    db.from('ai_competitors').select('name, domain').eq('workspace_id', report.workspace_id).eq('is_active', true),
    report.primary_brand_id
      ? db.from('workspace_brands').select('id, canonical_name, primary_domain')
        .eq('id', report.primary_brand_id).eq('workspace_id', report.workspace_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const overrideBrand = override.data;
  const ownBrandId = overrideBrand
    ? overrideBrand.id
    : (await db.from('workspace_brands').select('id').eq('workspace_id', report.workspace_id).eq('kind', 'own').maybeSingle()).data?.id ?? null;
  return {
    workspaceId: report.workspace_id,
    startDate,
    endDate,
    startISO: `${startDate}T00:00:00`,
    endISO: `${endDate}T23:59:59`,
    ownBrandId,
    overrideBrandId: overrideBrand?.id ?? null,
    primaryBrandName: overrideBrand?.canonical_name ?? profile.data?.brand_name ?? null,
    primaryBrandDomain: overrideBrand?.primary_domain ?? profile.data?.brand_url ?? null,
    competitors: competitors.data || [],
    log: log.child({ workspace_id: report.workspace_id, report_id: report.id }),
  };
}

export async function loadSharedReportData(db: Db, report: SharedReportRow): Promise<ReportData> {
  const ctx = await contextOf(db, report);
  const { bundle } = await getWorkspaceAnalytics(db, ctx.workspaceId, ctx.startDate, ctx.endDate, {
    primaryBrandId: ctx.overrideBrandId ?? undefined,
  });
  const { urls, buckets } = await loadCitations(db, ctx);

  const totalExecutions = bundle.overall?.total_executions || 0;
  const visibilityScore = bundle.overall?.visibility_score || 0;
  const totalMentions = Math.round((visibilityScore / 100) * totalExecutions);
  const trends = trendsOf(bundle);
  const competitors = leaderboardOf(bundle);
  const byPlatform = platformsOf(bundle, await platformCitations(ctx));
  const citations = citationMetrics(buckets, ctx);
  const topDomains = topDomainsOf(bundle);
  const sentiment = sentimentOf(bundle);
  const standing = standingOf(competitors, totalExecutions, totalMentions);

  // Only a workspace with no runs at all has no report. A brand at 0% visibility (common for
  // prospecting decks) still gets one: a 0% headline and the competitor comparison.
  if (totalExecutions === 0) throw new SharedReportError(404, 'No report data found');

  const topicPerformance = await topicsOf(db, ctx, bundle, buckets);
  const prompts = await promptResults(db, ctx);
  const { recommendations, mentionGap, mentionGapSummary } = await recommendationsOf(ctx, prompts, urls);

  const includedSections = report.included_sections || ['ai_search'];
  const organicData = includedSections.includes('organic_search') ? await organicSection(db, ctx) : null;
  const socialListeningData = includedSections.includes('social_listening') ? await socialSection(db, ctx) : null;
  const performance = queryPerformance(prompts);

  return {
    report: {
      id: report.id,
      title: report.title,
      time_period: report.time_period,
      start_date: ctx.startDate,
      end_date: ctx.endDate,
      included_sections: includedSections,
    },
    workspace: { primary_brand_name: ctx.primaryBrandName, primary_brand_domain: ctx.primaryBrandDomain },
    metrics: {
      visibilityScore,
      totalExecutions,
      totalMentions,
      avgSentiment: sentiment.avgSentiment,
      sentimentBreakdown: sentiment.breakdown,
      ...standing,
      queryCoverage: queryCoverage(prompts),
      totalQueriesTracked: prompts.length,
    },
    trends,
    competitors,
    byPlatform,
    topDomains,
    citationMetrics: citations,
    topicPerformance,
    mentionGap,
    mentionGapSummary,
    queryPerformance: performance,
    sentimentData: sentiment,
    recommendations,
    dateRange: { start: ctx.startDate, end: ctx.endDate },
    organicData,
    socialListeningData,
  };
}
