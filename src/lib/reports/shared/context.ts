import type { Logger } from '@/lib/log';

/** What every part of a shared report reads: whose report it is, for which brand and range. */
export interface ReportContext {
  workspaceId: string;
  startDate: string;
  endDate: string;
  /** The range as timestamps, for Postgres columns. */
  startISO: string;
  endISO: string;
  /** The protagonist brand: the report's override brand for a prospecting deck, else the workspace's own. */
  ownBrandId: string | null;
  primaryBrandName: string | null;
  primaryBrandDomain: string | null;
  /** The workspace's active tracked competitors. */
  competitors: { name: string | null; domain: string }[];
  log: Logger;
}
