/**
 * The analytics backend boundary. Tinybird serves Vercel and Cloudflare installs; plain ClickHouse
 * serves Docker and implements the same interface by rendering each endpoint with renderPipe() and
 * running the copy pipes as scheduled jobs. Application code reads through queryEndpoint
 * (./query.ts) and never talks to a backend directly.
 */
import type { IngestOptions, IngestResult } from '@/lib/tinybird/client';
import type { TinybirdDatasource } from '@/lib/tinybird/events';
import type { AnalyticsBackend } from './backend';
import type { PipeParams } from './params';
import type { PipeName } from './pipe-registry.generated';

export type AnalyticsDatasource = TinybirdDatasource;
export type { IngestOptions, IngestResult };

export interface QueryOptions {
  /** Abort a read after this long. Undefined: the backend default; 0: no timeout. */
  timeoutMs?: number;
  /** Retry once on a transient failure (network, 429, 5xx). Default true. */
  retry?: boolean;
}

export interface AnalyticsAdapter {
  readonly backend: AnalyticsBackend;
  /** Rows of an endpoint for these parameters. Throws AnalyticsQueryError when the backend refuses. */
  query<T>(name: PipeName, params: PipeParams, options?: QueryOptions): Promise<T[]>;
  /** Append rows to a datasource, batched under the backend's request limit. */
  ingest<T extends object>(datasource: AnalyticsDatasource, rows: T[], options?: IngestOptions): Promise<IngestResult>;
  /**
   * Delete the rows matching `condition` (built with sqlStr / sqlUuid from src/lib/tinybird/sql.ts)
   * and wait until they are gone. False when nothing matched.
   */
  deleteRows(datasource: AnalyticsDatasource, condition: string): Promise<boolean>;
  /** The cheapest query the backend answers, for the health route. */
  ping(timeoutMs: number): Promise<void>;
}
