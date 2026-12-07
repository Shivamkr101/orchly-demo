/**
 * Page 360 sources and metrics added by paid features, registered through @edition/page-metrics.
 * Separate from fields.ts so a registering module never imports the module that loads it.
 */
import { createRegistry } from '@/lib/edition/registry';
import type { MetricDef, SourceDef } from './fields';

export const pageSources = createRegistry<SourceDef>();
export const pageMetrics = createRegistry<MetricDef>();
