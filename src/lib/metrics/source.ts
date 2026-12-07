/**
 * A metrics source (Search Console, GA4, Bing, AI visibility, AI traffic, the Rank Tracker) as the
 * views it can answer, each served by one operation in lib/ops/metrics.ts and so by one variant of
 * query_metrics on every surface. Views return the insight/shape.ts envelope; totals come from the
 * database, never from adding up rows. A new source is a file here and one line there, never a tool.
 */
import type { z } from 'zod';
import type { AccessKey } from '@/lib/ops/access';
import type { Row } from '@/lib/insight';

interface MetricsContext {
  workspaceId: string;
}

/** What a source's run receives: its own filters, plus the dates every source takes. */
type SourceInput<S extends z.ZodRawShape> = z.infer<z.ZodObject<S>> & { date_from?: string; date_to?: string };

export interface MetricSource<V extends string = string, S extends z.ZodRawShape = z.ZodRawShape> {
  /** The `source` value in query_metrics, and the operation's suffix. */
  name: string;
  title: string;
  access: AccessKey;
  connection?: string;
  /** For the model: what the source is and how to read it. */
  description: string;
  /** Each view and what it answers, in the words a person would search. */
  views: Record<V, string>;
  /** The filters every view of this source takes (dates are common to all). */
  input: S;
  run(view: V, input: SourceInput<S>, ctx: MetricsContext): Promise<Row>;
}

export function defineSource<V extends string, S extends z.ZodRawShape>(s: MetricSource<V, S>): MetricSource<V, S> {
  return s;
}
