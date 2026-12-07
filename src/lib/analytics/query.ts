/**
 * The one entry point for analytics reads. Every endpoint read in the app (queryPipe and its cached
 * variants in src/lib/tinybird/query.ts, the Site Health reader) comes through here, so each call is
 * checked against the generated endpoint names and refused without a valid workspace_id before any
 * backend sees it.
 */
import { assertWorkspaceScoped } from '@/lib/tinybird/tenancy';
import type { AnalyticsAdapter, QueryOptions } from './adapter';
import { analyticsBackend } from './backend';
import { clickhouseAnalytics } from './clickhouse';
import type { PipeParams } from './params';
import type { PipeName } from './pipe-registry.generated';
import { tinybirdAnalytics } from './tinybird';

/** The configured backend: ClickHouse when CLICKHOUSE_URL is set, otherwise Tinybird. */
export function analytics(): AnalyticsAdapter {
  return analyticsBackend() === 'clickhouse' ? clickhouseAnalytics : tinybirdAnalytics;
}

export async function queryEndpoint<T>(name: PipeName, params: PipeParams, options?: QueryOptions): Promise<T[]> {
  assertWorkspaceScoped(name, params);
  return analytics().query<T>(name, params, options);
}
