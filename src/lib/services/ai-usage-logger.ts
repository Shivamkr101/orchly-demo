/**
 * Writes `usage_events`: what every paid vendor call actually cost. Cost-of-goods telemetry, kept
 * apart from customer billing because much of it is never charged. Every row carries `cost_source`
 * (vendor, rated, fixed or unknown) so an unpriced call stays visible instead of a silent zero.
 * Fire-and-forget, so metering never breaks the path it wraps, but loud in the logs when it fails.
 */
import { gatewayCost } from '@/lib/ai/gateway';
import { captureGenerations, type GenerationEvent } from '@/lib/ai/usage-analytics';
import type { UsageFeature } from './usage-features';
import { priceProviderCall, type MeteredVendor } from './provider-rates';
import { creditsFor } from './credit-pricing';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';
import type { Db } from '@/lib/supabase/db';
import type { Json } from '@/types/database';

type CostSource = 'vendor' | 'rated' | 'fixed' | 'unknown';

export interface AiUsageLogEntry {
  organization_id: string;
  workspace_id: string;
  user_id?: string | null;
  /**
   * Which surface spent the money. Closed set — see `usage-features.ts`.
   *
   * Typed rather than free text because the previous free-text column drifted into four names for
   * image generation and three for content scoring, which makes a per-feature cost report look
   * precise while being wrong. A new surface must add itself to the registry to be loggable.
   */
  feature: UsageFeature;
  action_type: string;
  model: string;
  /** Who served the call: 'gateway' for every model call, the vendor's name for everything else. */
  provider?: string;
  input_tokens?: number | null;
  output_tokens?: number | null;
  total_tokens?: number | null;
  /**
   * Input tokens the provider served from its prompt cache. INCLUDED in input_tokens, not additional
   * to it, so `cached/input` is the hit rate for the call.
   *
   * Recorded because the cache is the single biggest lever on what an agent turn costs.
   */
  cached_input_tokens?: number | null;
  /** Output tokens spent thinking. Billed as output and included in output_tokens. */
  reasoning_tokens?: number | null;
  cost_usd?: number | null;
  cost_source?: CostSource;
  duration_ms?: number | null;
  status?: string;
  error_message?: string | null;
  byok?: boolean;
  request_metadata?: { [key: string]: Json | undefined };
  /** AI Gateway's generation id, the receipt that reconciles this row against its dashboard. */
  generation_id?: string | null;
  /** The agent run, thread or job that caused this call, so cost rolls up to a unit of work. */
  run_id?: string | null;
  /** Non-token quantities: images, pages scraped, SERP queries, provider credits. */
  units?: number | null;
  unit_kind?: string | null;
  /** What the customer was charged. Zero during Phase 1 — we are instrumenting, not billing. */
  credits?: number | null;
}

/** Record one paid vendor call. Never throws. */
export async function logAiUsage(
  supabase: Db,
  entry: AiUsageLogEntry,
): Promise<void> {
  try {
    const costUsd = entry.cost_usd ?? null;
    // A row without a figure is recorded as unknown, never as a silent zero.
    const costSource: CostSource = costUsd == null ? 'unknown' : entry.cost_source ?? 'vendor';

    /*
     * What the customer pays for this call.
     *
     * Derived here so the price and the cost are written in the same statement and cannot disagree.
     * Zero for anything quota-funded or free, which is most rows — `creditsFor` reads the feature's
     * funding rather than trusting the caller to remember which is which.
     */
    const credits = entry.credits ?? creditsFor({
      feature: entry.feature,
      costUsd,
      units: entry.units,
      unitKind: entry.unit_kind,
    });

    const { data: inserted, error } = await supabase.from('usage_events').insert({
      organization_id: entry.organization_id,
      workspace_id: entry.workspace_id,
      user_id: entry.user_id || null,
      feature: entry.feature,
      action_type: entry.action_type,
      model: entry.model,
      generation_id: entry.generation_id || null,
      provider: entry.provider || 'gateway',
      input_tokens: entry.input_tokens ?? null,
      output_tokens: entry.output_tokens ?? null,
      total_tokens: entry.total_tokens ?? null,
      cached_input_tokens: entry.cached_input_tokens ?? null,
      reasoning_tokens: entry.reasoning_tokens ?? null,
      cost_usd: costUsd,
      cost_source: costSource,
      duration_ms: entry.duration_ms ?? null,
      status: entry.status || 'success',
      error_message: entry.error_message || null,
      byok: entry.byok || false,
      run_id: entry.run_id || null,
      units: entry.units ?? null,
      unit_kind: entry.unit_kind ?? null,
      credits,
      request_metadata: entry.request_metadata || {},
    }).select('id').single();

    if (error) {
      void log.error('insert failed', error);
      return;
    }

    /*
     * Debit the customer for work that has no run behind it.
     *
     * Run-scoped work is charged per turn by `charge_run_usage` (src/lib/services/credits.ts).
     * Everything else (a chat turn, an enrichment, an outreach email, a page audit) has no run, so
     * without this it was metered and never billed. That was not
     * a small gap: it meant `used` never grew for chat, so the balance never fell, so the gate in
     * front of chat could never fire however much someone used it.
     *
     * Keyed on the usage_event row, which is created exactly once, so the charge is naturally
     * idempotent without the caller having to invent a key.
     */
    const eventId = (inserted as { id?: string } | null)?.id;
    if (credits > 0 && !entry.run_id && eventId) {
      const { error: chargeError } = await supabase.rpc('consume_credits', {
        p_org_id: entry.organization_id,
        p_credits: credits,
        p_entry: 'debit',
        p_key: `usage:${eventId}`,
        p_workspace_id: entry.workspace_id ?? undefined,
        p_user_id: entry.user_id ?? undefined,
        p_feature: entry.feature,
        p_context: { usage_event_id: eventId },
      });
      // The work already happened, so a failure here is a lost charge, not a blocked action. Loud,
      // because a meter that silently drops revenue is the failure this system exists to end.
      if (chargeError) void log.error('post-hoc charge failed', chargeError);
    }
  } catch (err) {
    void log.error('exception', errorMessage(err));
  }
}

type UsageEntry = Omit<
  AiUsageLogEntry,
  'organization_id' | 'cost_usd' | 'cost_source' | 'input_tokens' | 'output_tokens' | 'total_tokens' | 'cached_input_tokens' | 'reasoning_tokens' | 'generation_id' | 'provider'
> & {
  /** Resolved from the workspace when omitted. */
  organization_id?: string | null;
  /**
   * When the first generation went out, as epoch ms. Each step only carries the time it FINISHED,
   * so without this the first generation's latency has nothing to subtract from.
   */
  started_at?: number | null;
  /**
   * The call is already traced to PostHog (lib/ai/tracing.ts), so it is not sent again as a
   * background generation. Set by the agent loops that pass `agentTracing`.
   */
  traced?: boolean;
};

export interface RecordedUsage {
  /** Tokens across every generation, for budget checks. */
  totalTokens: number;
  /** usage_events rows written, one per generation. */
  generations: number;
}

/**
 * Record every generation an AI SDK call made: one usage_events row each, priced from the exact
 * cost AI Gateway returned for it.
 *
 * A `generateText` or `streamText` call with tools is several generations (one per step), and each
 * is a separate charge. Recording the call as one row, from the top-level usage and the last
 * step's id, is how a 28-step chat turn once billed as a single generation. So this walks
 * `result.steps` and writes each step as its own row, with its own cost, tokens, latency and tool
 * calls. Anything without steps (an embedding or image call) is one generation.
 *
 * Awaited by callers rather than fired and forgotten: on a serverless runtime a floating promise is
 * routinely killed when the function returns, and a meter that silently drops writes under load is
 * the failure this table exists to prevent.
 */
/** The parts of an AI SDK result, or of one of its steps, that the meter reads. */
interface ModelStep {
  usage?: {
    tokens?: number;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    inputTokenDetails?: { cacheReadTokens?: number };
    outputTokenDetails?: { reasoningTokens?: number };
  };
  providerMetadata?: Parameters<typeof gatewayCost>[0];
  toolCalls?: readonly { toolName?: string }[];
  response?: { timestamp?: Date | string | number };
}

export async function recordModelUsage(supabase: Db, result: ModelStep & { steps?: readonly ModelStep[] }, entry: UsageEntry): Promise<RecordedUsage> {
  const steps: readonly ModelStep[] = result.steps?.length ? result.steps : [result];
  const { started_at, organization_id, traced, ...rest } = entry;
  const orgId = organization_id ?? (await getOrgIdFromWorkspace(supabase, entry.workspace_id));
  if (!orgId) {
    // Loud, because a call nobody can bill is a real charge that disappears from the ledger.
    void log.error('Model call unmetered: no organization for the workspace', undefined, { workspace_id: entry.workspace_id });
  }
  const base = { ...rest, organization_id: orgId ?? '' };
  // A step reports when it finished, so its own time is the gap since the one before it.
  let previous = Number(started_at) || 0;
  let totalTokens = 0;
  const analytics: GenerationEvent[] = [];
  for (const [i, step] of steps.entries()) {
    const usage = step.usage ?? {};
    const tokens = typeof usage.tokens === 'number' ? usage.tokens : undefined; // embeddings report `tokens`
    const inputTokens: number | null = usage.inputTokens ?? tokens ?? null;
    const outputTokens: number | null = usage.outputTokens ?? null;
    const stepTotal: number | null = usage.totalTokens ?? (inputTokens != null || outputTokens != null ? (inputTokens ?? 0) + (outputTokens ?? 0) : null);
    totalTokens += stepTotal ?? 0;

    const finished = finishedAt(step);
    const duration = previous && finished && finished > previous ? finished - previous : entry.duration_ms ?? null;
    if (finished) previous = finished;

    if (!orgId) continue;
    const { costUsd, generationId } = gatewayCost(step?.providerMetadata);
    await logAiUsage(supabase, {
      ...base,
      provider: 'gateway',
      generation_id: generationId,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: stepTotal,
      cached_input_tokens: usage.inputTokenDetails?.cacheReadTokens ?? null,
      reasoning_tokens: usage.outputTokenDetails?.reasoningTokens ?? null,
      cost_usd: costUsd,
      cost_source: 'vendor',
      duration_ms: duration,
      request_metadata: {
        ...(base.request_metadata ?? {}),
        ...(steps.length > 1 ? { step: i, steps_in_call: steps.length } : {}),
        ...(Array.isArray(step?.toolCalls) && step.toolCalls.length ? { tool_calls: step.toolCalls.map((tc) => tc.toolName).filter(Boolean) } : {}),
      },
    });
    analytics.push({
      feature: entry.feature,
      model: entry.model,
      workspaceId: entry.workspace_id,
      organizationId: orgId,
      userId: entry.user_id,
      generationId,
      inputTokens,
      outputTokens,
      cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? null,
      reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? null,
      costUsd,
      durationMs: duration,
      runId: entry.run_id,
    });
  }
  // One PostHog batch per call, after the rows are safe.
  if (!traced) await captureGenerations(analytics);
  return { totalTokens, generations: steps.length };
}

/** When a step completed, as epoch ms, from the response timestamp the SDK records. */
function finishedAt(step: ModelStep): number {
  const t = step.response?.timestamp;
  if (t instanceof Date) return t.getTime();
  const n = typeof t === 'string' ? Date.parse(t) : Number(t);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Record one paid call to a vendor that does not report cost — Context.dev, DataForSEO, Bright Data,
 * Snov, or a direct OpenAI image request.
 *
 * The units are the point. A rate we do not have yet can be applied retroactively; a volume we
 * failed to record is gone forever. So this always writes the unit count, and writes a cost only
 * when `provider-rates.ts` has a rate backed by something real.
 */
export async function logProviderCall(
  supabase: Db,
  entry: {
    organization_id: string;
    workspace_id: string;
    user_id?: string | null;
    feature: UsageFeature;
    vendor: MeteredVendor;
    unitKind: string;
    units: number;
    run_id?: string | null;
    duration_ms?: number | null;
    status?: string;
    error_message?: string | null;
    request_metadata?: { [key: string]: Json | undefined };
    /**
     * What to charge, when it is not `units x rate`.
     *
     * `units` is what the VENDOR bills — Snov credits, Context.dev credits — and it has to stay that,
     * because `provider_volume` divides an invoice by it to derive a real rate. What we charge the
     * customer is a separate question with a separate answer: one contact lookup is one price
     * whether the waterfall spent one provider credit or six reaching it.
     *
     * Omit it and the price is derived from units, which is right for everything billed per unit.
     */
    credits?: number;
  },
): Promise<void> {
  const priced = priceProviderCall(entry.vendor, entry.unitKind, entry.units);
  await logAiUsage(supabase, {
    organization_id: entry.organization_id,
    workspace_id: entry.workspace_id,
    user_id: entry.user_id ?? null,
    feature: entry.feature,
    action_type: entry.unitKind,
    model: entry.vendor,
    provider: entry.vendor,
    units: entry.units,
    unit_kind: entry.unitKind,
    cost_usd: priced.costUsd,
    cost_source: priced.source,
    run_id: entry.run_id ?? null,
    duration_ms: entry.duration_ms ?? null,
    status: entry.status ?? 'success',
    error_message: entry.error_message ?? null,
    request_metadata: entry.request_metadata ?? {},
    credits: entry.credits,
  });
}

/** Resolve an org id from a workspace id, cached for the life of the process. */
const orgCache = new Map<string, string>();

export async function getOrgIdFromWorkspace(
  supabase: Db,
  workspaceId: string,
): Promise<string | null> {
  if (orgCache.has(workspaceId)) return orgCache.get(workspaceId)!;
  try {
    const { data, error } = await supabase
      .from('workspaces')
      .select('organization_id')
      .eq('id', workspaceId)
      .single();
    if (error || !data?.organization_id) return null;
    orgCache.set(workspaceId, data.organization_id);
    return data.organization_id;
  } catch {
    return null;
  }
}
