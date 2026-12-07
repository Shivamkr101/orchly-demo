/**
 * The shared report payload: GET /api/shared-reports/[token]/data returns a ReportData, which the
 * share page renders. Client-safe: types only.
 */

export interface ReportData {
  report: {
    id: string
    title: string | null
    time_period: string
    start_date: string | null
    end_date: string | null
    included_sections?: string[]
  }
  workspace: {
    primary_brand_name: string | null
    primary_brand_domain: string | null
  }
  metrics: {
    visibilityScore: number
    totalExecutions: number
    totalMentions: number
    avgSentiment: number | null
    sentimentBreakdown: {
      positive: number
      negative: number
      neutral: number
      total: number
    }
    shareOfVoice: number
    industryRank: number | null
    totalCompetitors: number
    percentile: number | null
    queryCoverage: number
    totalQueriesTracked: number
  }
  trends: Array<{
    date: string
    visibilityScore: number
    mentionRate: number
    sentiment: number | null
    avgPosition: number | null
  }>
  competitors: Array<{
    competitorName: string
    domain: string | null
    avgVisibilityScore: number
    avgRank: number | null
    avgSentiment: number | null
    isPrimaryBrand: boolean
  }>
  byPlatform: Array<{
    model: string
    totalExecutions: number
    mentionCount: number
    mentionRate: number
    avgVisibilityScore: number
    citations: number
    avgPosition: number | null
    avgSentiment: number | null
  }>
  topDomains: Array<{
    domain: string
    totalCitations: number
    isOwnDomain: boolean
  }>
  citationMetrics?: {
    ownerCounts: {
      ourBrand: number
      competitors: number
      others: number
    }
    contentTypeCounts: Record<string, number>
    sourceTypeCounts: Record<string, number>
  }
  queryPerformance: {
    bestQueries: Array<{
      query: string
      topic: string
      totalExecutions: number
      avgVisibility: number
      isMentioned: boolean
    }>
    opportunities: Array<{
      query: string
      topic: string
      totalExecutions: number
      avgVisibility: number
      isMentioned: boolean
    }>
    totalTracked: number
    mentionedCount: number
  }
  sentimentData?: {
    breakdown: {
      positive: number
      negative: number
      neutral: number
      total: number
    }
    avgSentiment: number | null
  }
  topicPerformance?: Array<{
    topicId: string
    topicName: string
    visibility: number
    citations: number
    position: number | null
    sentiment: number | null
    /** Top brands in the topic, ranked by share of answers that name them. */
    brands?: Array<{ rank: number; name: string; domain: string | null; isPrimary: boolean }>
  }>
  mentionGap?: Array<{
    url: string
    domain: string
    count: number
    brandMentioned: boolean | null
    competitorOwned: boolean
    competitorName: string | null
  }>
  mentionGapSummary?: {
    sources: number
    citations: number
    competitorSources: number
  }
  recommendations?: {
    contentOpportunities: Array<{ query: string; topic: string; totalExecutions: number; avgVisibility: number }>
    contentIdeas?: Array<{ idea: string; format: string; source: 'prompt' | 'fanout' | 'citation'; metric: string }>
    citationOpportunities: Array<{ url: string; domain: string; count: number }>
    communityOpportunities: Array<{ url: string; domain: string; count: number }>
  }
  dateRange: {
    start: string
    end: string
  }
  /** Null when the section is off or has no data. */
  organicData?: {
    summary: {
      totalClicks: number
      totalImpressions: number
      avgCtr: number
      avgPosition: number
    }
    dailyMetrics: Array<{ date: string; total_clicks: number; total_impressions: number; avg_ctr: number; avg_position: number }>
    topPages: Array<{ page_url: string; total_clicks: number; total_impressions: number; avg_ctr: number; avg_position: number }>
    topKeywords: Array<{ query: string; total_clicks: number; total_impressions: number; avg_ctr: number; avg_position: number }>
  } | null
  /** Null when the section is off or failed to load. */
  socialListeningData?: {
    summary: {
      totalMentions: number
      positive: number
      negative: number
      neutral: number
    }
    mentionTypeBreakdown: Record<string, number>
    platformBreakdown: Record<string, number>
    topMentions: Array<{
      title: string; url: string; platform: string; subreddit: string
      author: string; score: number; numComments: number
      sentiment: string | null; mentionType: string; createdAt: string | null
    }>
  } | null
}

export type ReportMetrics = ReportData['metrics']
export type ReportCompetitor = ReportData['competitors'][number]
export type OrganicData = NonNullable<ReportData['organicData']>
export type SocialListeningData = NonNullable<ReportData['socialListeningData']>
export type ContentIdea = NonNullable<NonNullable<ReportData['recommendations']>['contentIdeas']>[number]
