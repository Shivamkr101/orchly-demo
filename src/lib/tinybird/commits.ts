/**
 * Slice commits: a GSC or GA4 re-sync replaces a day without deleting it. A sync appends rows under
 * one fresh `ingested_at`, then writes one slice_commits row per (datasource, day); readers keep only
 * the newest committed version (see slice_commits.datasource). A sync that fails part-way commits
 * nothing, so its rows are never read, and no delete job competes for Tinybird's three delete slots.
 */
import { ingest } from '@/lib/analytics/write';
import type { TinybirdDatasource } from './events';
import { utcDay } from '@/lib/dates/utc';

/** The re-synced tables, each committed on its own (their versions are independent). */
export type CommittedDatasource =
  | 'gsc_facts' | 'gsc_totals_daily' | 'gsc_page_daily'
  | 'ga_traffic_daily' | 'ga_events_daily' | 'ga_breakdowns_daily';

export interface SliceCommitRow {
  workspace_id: string;
  datasource: CommittedDatasource;
  /** GSC site_url or GA4 property_id. */
  source_key: string;
  date: string;
  /** The ingested_at every data row of this write carries. */
  version: string;
  /** Data rows written for that date (ga_breakdowns_daily: only dimension = 'page' rows). */
  rows: number;
}

/** Every calendar day in [start, end], both 'YYYY-MM-DD', inclusive. Empty when end is before start. */
export function datesInRange(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || Number.isNaN(last.getTime())) throw new Error(`Invalid date range ${start}..${end}`);
  for (; d <= last; d.setUTCDate(d.getUTCDate() + 1)) out.push(utcDay(d));
  return out;
}

/** Counts data rows per date as a sync streams them, per datasource. */
export class RowCounter {
  private readonly counts = new Map<CommittedDatasource, Map<string, number>>();

  add<T extends { date: string }>(datasource: CommittedDatasource, rows: T[], include: (row: T) => boolean = () => true): void {
    let byDate = this.counts.get(datasource);
    if (!byDate) this.counts.set(datasource, (byDate = new Map()));
    for (const r of rows) if (include(r)) byDate.set(r.date, (byDate.get(r.date) ?? 0) + 1);
  }

  get(datasource: CommittedDatasource, date: string): number {
    return this.counts.get(datasource)?.get(date) ?? 0;
  }
}

/**
 * The commit rows for one finished write: every day of the range for every datasource written,
 * including days with no rows (that is how a day Google stopped returning becomes empty).
 */
export function buildCommitRows(params: {
  workspaceId: string;
  sourceKey: string;
  version: string;
  startDate: string;
  endDate: string;
  datasources: CommittedDatasource[];
  counter: RowCounter;
}): SliceCommitRow[] {
  const days = datesInRange(params.startDate, params.endDate);
  return params.datasources.flatMap((datasource) =>
    days.map((date) => ({
      workspace_id: params.workspaceId,
      datasource,
      source_key: params.sourceKey,
      date,
      version: params.version,
      rows: params.counter.get(datasource, date),
    })),
  );
}

/**
 * Append data rows for a write that will be committed: waits until Tinybird has written them, so a
 * commit sent afterwards can never be readable before its rows are.
 */
export function ingestForCommit<T extends { date: string }>(datasource: TinybirdDatasource, rows: T[]) {
  return ingest(datasource, rows, { wait: true });
}

/** Make a finished write the current version of its days. Call only after every data row landed. */
export async function commitSlices(rows: SliceCommitRow[]): Promise<void> {
  if (!rows.length) return;
  const res = await ingest('slice_commits', rows, { wait: true });
  if (res.quarantined_rows > 0) {
    throw new Error(`slice_commits: ${res.quarantined_rows} of ${rows.length} commit rows quarantined`);
  }
}
