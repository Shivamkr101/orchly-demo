/**
 * The share token is the credential for a shared report: every public route looks the report up
 * here, so an inactive or expired link is refused the same way everywhere.
 */
import type { Db } from '@/lib/supabase/db';
import type { Tables } from '@/types/database';
import { utcDay } from '@/lib/dates/utc';
import { RouteError } from '@/lib/route/error';

export type SharedReportRow = Tables<'shared_reports'>;

/** Why a token does not open a report, with the status and message the public routes answer. */
/** A share link that does not lead to a report; route() answers it with its status. */
export class SharedReportError extends RouteError {
  constructor(status: 404 | 410, message: string) {
    super(status, message);
    this.name = 'SharedReportError';
  }
}

export async function findSharedReport(db: Db, token: string): Promise<SharedReportRow> {
  const { data: report, error } = await db
    .from('shared_reports')
    .select('*')
    .eq('share_token', token)
    .eq('is_active', true)
    .single();
  if (error || !report) throw new SharedReportError(404, 'Report not found or expired');
  if (report.expires_at && new Date(report.expires_at) < new Date()) throw new SharedReportError(410, 'Report has expired');
  return report;
}

/** The report's range: its own dates, else the last 30 days. */
export function reportRange(report: Pick<SharedReportRow, 'start_date' | 'end_date'>): { startDate: string; endDate: string } {
  return {
    startDate: report.start_date || utcDay(Date.now() - 30 * 24 * 60 * 60 * 1000),
    endDate: report.end_date || utcDay(),
  };
}
