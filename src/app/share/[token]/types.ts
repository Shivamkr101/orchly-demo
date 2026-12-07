/**
 * Types for the share page: the report payload (src/lib/reports/report-data.ts) and the branding
 * GET /api/shared-reports/[token] returns.
 */
export type { ReportData, ReportMetrics, ReportCompetitor, OrganicData, SocialListeningData, ContentIdea } from '@/lib/reports/report-data'

/** White-label branding from the report meta route. Either field can be null. */
export interface Branding {
  organization_name?: string | null
  logo_url?: string | null
}

export type ShareTarget = 'linkedin' | 'twitter' | 'email' | 'copy'

