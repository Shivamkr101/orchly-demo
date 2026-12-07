/**
 * Background model calls (brand detection, perception, site health, enrichment, images, embeddings) as
 * PostHog `$ai_generation` events with the Gateway's exact cost, so all spend splits by model, feature
 * and workspace. Already-traced calls (`traced`) are skipped to avoid double counting. Plain awaited
 * fetch: a serverless function can freeze on return and lose a queue. Never throws; off without a token.
 */
import { publicEnv } from '@/lib/public-env';
import { aiEventProperties, workspaceDistinctId, workspaceLabel } from './analytics-context';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';

export interface GenerationEvent {
  feature: string;
  model: string;
  workspaceId: string;
  organizationId: string;
  userId?: string | null;
  generationId?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cachedInputTokens?: number | null;
  reasoningTokens?: number | null;
  costUsd?: number | null;
  durationMs?: number | null;
  runId?: string | null;
}

export async function captureGenerations(events: GenerationEvent[]): Promise<void> {
  const token = publicEnv().posthogKey;
  if (!token || !events.length) return;
  const host = publicEnv().posthogHost;
  const environment = process.env.VERCEL_ENV ?? 'development';
  const timestamp = new Date().toISOString();

  const ids = [...new Set(events.map((e) => e.workspaceId))];
  const named = new Map(await Promise.all(ids.map(async (id) => [id, await workspaceLabel(id)] as const)));

  const batch = events.map((e) => {
    const label = named.get(e.workspaceId)!;
    return {
      event: '$ai_generation',
      // A person when there is one, else the workspace, so background work still groups by customer.
      distinct_id: e.userId || workspaceDistinctId(e.workspaceId),
      timestamp,
      properties: {
        // A workspace stands in as a person named after it, so the Users list reads "Acme (workspace)"
        // rather than a uuid. A person's own profile is the browser's (lib/posthog.ts) and left alone.
        ...(e.userId ? {} : {
          $set: {
            name: `${label.workspaceName ?? e.workspaceId} (workspace)`,
            is_workspace: true,
            workspace_id: e.workspaceId,
            workspace_name: label.workspaceName ?? undefined,
            organization_name: label.organizationName ?? undefined,
          },
        }),
        $ai_trace_id: e.runId || e.generationId || undefined,
        $ai_span_name: e.feature,
        $ai_model: e.model,
        $ai_provider: e.model.split('/')[0],
        $ai_input_tokens: e.inputTokens ?? undefined,
        $ai_output_tokens: e.outputTokens ?? undefined,
        $ai_cache_read_input_tokens: e.cachedInputTokens ?? undefined,
        $ai_reasoning_tokens: e.reasoningTokens ?? undefined,
        $ai_total_cost_usd: e.costUsd ?? undefined,
        // AI SDK input counts include cached tokens. Without this PostHog prices an Anthropic call's
        // input in full and then adds the cache reads on top, when it has to price one itself.
        $ai_cache_reporting_exclusive: false,
        $ai_latency: e.durationMs != null ? e.durationMs / 1000 : undefined,
        // Same keys the agent traces and MCP calls carry, so one breakdown covers all three.
        ...aiEventProperties({ workspaceId: e.workspaceId, label, feature: e.feature, userId: e.userId }),
        organization_id: e.organizationId,
        generation_id: e.generationId ?? undefined,
        run_id: e.runId ?? undefined,
        environment,
        source: 'usage_events',
      },
    };
  });

  try {
    const res = await fetch(`${host}/batch/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: token, batch }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) log.warn('PostHog rejected batch', { detail: res.status });
  } catch (err) {
    log.warn('PostHog send failed', { detail: errorMessage(err) });
  }
}
