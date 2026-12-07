/**
 * Analytics writes for application code: append rows and delete a slice, on whichever backend this
 * install uses. Callers import these instead of a backend client, so nothing outside
 * src/lib/analytics talks to Tinybird or ClickHouse directly.
 */
import type { AnalyticsDatasource, IngestOptions, IngestResult } from './adapter';
import { analytics } from './query';

export type { IngestOptions, IngestResult };
export { analyticsWritable } from './backend';

/** Append rows, batched under the backend's request limit. Safe to call with []. */
export function ingest<T extends object>(datasource: AnalyticsDatasource, rows: T[], options?: IngestOptions): Promise<IngestResult> {
  return analytics().ingest(datasource, rows, options);
}

/**
 * Delete the rows matching `condition` (built with sqlStr / sqlUuid from src/lib/tinybird/sql.ts)
 * and return once they are gone. False when nothing matched.
 */
export function deleteRows(datasource: AnalyticsDatasource, condition: string): Promise<boolean> {
  return analytics().deleteRows(datasource, condition);
}
