/**
 * Background functions served at /api/inngest. The community edition's functions are listed here;
 * paid features and Orchly Cloud operations add theirs to `paidFunctions` from ee/server.ts.
 */
import type { InngestFunction } from 'inngest';
import { createRegistry } from '@/lib/edition/registry';
import { gscIndexingScheduler, gscIndexingSync } from './gsc-indexing';
import { gscDailySync, gscBackfill, gscSiteSync } from './gsc-sync';
import { gaDailySync, gaBackfill, gaPropertySync } from './ga4-tinybird-sync';
import { bingDailySync, bingSiteSync } from './bing-sync';
import { promptTrackingOrchestrator } from './ai-visibility/orchestrator';
import { promptExecutor } from './ai-visibility/executor';
import { visibilityDataVersion } from './ai-visibility/data-version';
import { promptIntentOnAdd, promptIntentSweep } from './ai-visibility/prompt-intent';
import { perceptionSchedule, perceptionSetup, perceptionRun, perceptionAnswer } from './perception';
import { brandMentionProcessor, brandMentionWorkspaceScan } from './brand-mention-processor';
import { BRAND_BRAIN_FUNCTIONS } from './brand-brain';
import { shoppingCatalogImport, shoppingCatalogSync } from './shopping-catalog';
import { sitemapSyncScheduler, sitemapSyncRun } from './sitemap-processor';
import { weeklySnapshotEmailer, snapshotEmailSend } from './snapshot-emails';
import { apiUsageFlush } from './api-usage-flush';
import { agentResultsCleanup } from './agent-results-cleanup';
import { analyticsCopyFunctions } from './analytics-copies';
import { analyticsBackend } from '@/lib/analytics/backend';
import { telemetryEnabled } from '@/lib/telemetry/install-ping';
import { installPing } from './install-ping';

export const paidFunctions = createRegistry<InngestFunction.Any>();

export const communityFunctions: InngestFunction.Any[] = [
  // Search Console, GA4 and Bing into the analytics store
  gscDailySync, gscBackfill, gscSiteSync,
  gscIndexingScheduler, gscIndexingSync,
  gaDailySync, gaBackfill, gaPropertySync,
  bingDailySync, bingSiteSync,

  // AI Visibility: collecting answers, intent labels, perception and brand mentions
  promptTrackingOrchestrator, promptExecutor, visibilityDataVersion,
  promptIntentOnAdd, promptIntentSweep,
  perceptionSchedule, perceptionSetup, perceptionRun, perceptionAnswer,
  brandMentionProcessor, brandMentionWorkspaceScan,

  // Brand Brain, Shopping catalog and the site's sitemaps
  ...BRAND_BRAIN_FUNCTIONS,
  shoppingCatalogImport, shoppingCatalogSync,
  sitemapSyncScheduler, sitemapSyncRun,

  // Weekly report emails, API usage metering, expired saved results
  weeklySnapshotEmailer, snapshotEmailSend,
  apiUsageFlush,
  agentResultsCleanup,

  // Scheduled Tinybird copy pipes, run by us only on plain ClickHouse (Tinybird runs its own)
  ...(analyticsBackend() === 'clickhouse' ? analyticsCopyFunctions : []),

  // The daily install ping, on self-hosted installs that have not turned it off
  ...(telemetryEnabled() ? [installPing] : []),
];

export function allFunctions(): InngestFunction.Any[] {
  return [...communityFunctions, ...paidFunctions.list()];
}
