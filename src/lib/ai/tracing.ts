/**
 * Agent chat and run tracing to PostHog LLM analytics, one session per conversation or run, under the
 * browser's `distinct_id`. Only agents opt in (`telemetry: { integrations: agentTracing }`): bulk
 * background calls are costed in usage_events and would multiply event volume. A tool answering
 * `{ ok: false }` is a failed span, so Errors shows what a person saw fail. Off without a token.
 */
import { publicEnv } from '@/lib/public-env';
import { OpenTelemetry } from '@ai-sdk/otel';
import { PostHogSpanProcessor } from '@posthog/ai/otel';
import { aiEventProperties, workspaceDistinctId, workspaceLabel } from './analytics-context';

const token = publicEnv().posthogKey;

/*
 * One processor per process, shared through globalThis: instrumentation.ts registers it and route
 * code flushes it, and Next.js can bundle those two separately, which would otherwise give each its
 * own instance and a flush that reaches nothing.
 */
const shared = globalThis as typeof globalThis & { __aiTracingProcessor?: PostHogSpanProcessor };
export const tracingProcessor: PostHogSpanProcessor | undefined = token
  ? (shared.__aiTracingProcessor ??= new PostHogSpanProcessor({ projectToken: token, host: publicEnv().posthogHost }))
  : undefined;

/** What every traced call puts in `runtimeContext`; each key is also a property on its events. */
export interface TraceContext {
  /** 'agent-chat-turn', 'doc-chat-turn', 'agent-run-turn'. */
  traceName: string;
  /** The person, as the browser identifies them. */
  userId?: string | null;
  /** The conversation or run, so its turns group into one session. */
  sessionId?: string | null;
  workspaceId: string;
  [key: string]: string | number | null | undefined;
}

const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/**
 * A trace context with the workspace's name, organization and the feature's label and area added,
 * so traces break down by the same keys as background generations and MCP calls. The lookup is
 * cached per instance (analytics-context.ts), so only a cold instance pays a round trip.
 */
export async function describeTrace(ctx: TraceContext): Promise<TraceContext> {
  const label = await workspaceLabel(ctx.workspaceId);
  const feature = typeof ctx.feature === 'string' ? ctx.feature : null;
  return { ...aiEventProperties({ workspaceId: ctx.workspaceId, label, feature, userId: ctx.userId }), ...ctx };
}

/**
 * Agent tools report a failure as a result, `{ ok: false, error }`, so the model can read it and
 * recover. To the AI SDK that is a successful call, so the span was never marked failed and PostHog's
 * Errors tab stayed empty while chat showed failures. Recorded here as an error instead; the model
 * still receives the result unchanged, this only changes what the span says.
 */
class AgentTelemetry extends OpenTelemetry {
  override onToolExecutionEnd(event: Parameters<OpenTelemetry['onToolExecutionEnd']>[0]): void {
    const out = event.toolOutput as { type: string; output?: unknown };
    const result = out.type === 'tool-result' ? (out.output as { ok?: unknown; error?: unknown } | null) : null;
    if (result && typeof result === 'object' && result.ok === false) {
      const error = new Error(`${event.toolCall.toolName}: ${typeof result.error === 'string' ? result.error : JSON.stringify(result.error ?? 'failed')}`);
      error.name = 'ToolFailed';
      return super.onToolExecutionEnd({ ...event, toolOutput: { ...out, type: 'tool-error', error } } as typeof event);
    }
    return super.onToolExecutionEnd(event);
  }
}

/** Pass as `telemetry.integrations` on a call that should be traced. */
export const agentTracing = tracingProcessor
  ? new AgentTelemetry({
      enrichSpan: ({ runtimeContext }) => {
        const { userId, sessionId, traceName, ...rest } = (runtimeContext ?? {}) as Record<string, unknown>;
        const workspaceId = text(rest.workspaceId);
        // The rest (workspace, agent, feature, model, turn...) become event properties, snake_cased
        // so they read like PostHog's own, for breaking cost and latency down by them.
        const properties = Object.fromEntries(
          Object.entries(rest)
            .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
            .map(([k, v]) => [k.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`), v as string | number]),
        );
        return {
          ...properties,
          // A run nobody started (a schedule) belongs to its workspace, not a random id.
          'posthog.distinct_id': text(userId) ?? (workspaceId ? workspaceDistinctId(workspaceId) : undefined),
          $ai_session_id: text(sessionId),
          $ai_trace_name: text(traceName),
          // AI SDK input counts include cached tokens. Without this PostHog prices an Anthropic
          // call's input in full and then adds the cache reads and writes on top: 3-5x the real cost.
          $ai_cache_reporting_exclusive: false,
          environment: process.env.VERCEL_ENV ?? 'development',
        };
      },
    })
  : undefined;

/** Every key of a trace context, for `telemetry.includeRuntimeContext`. */
export function includeAll(ctx: TraceContext): Record<string, true> {
  return Object.fromEntries(Object.keys(ctx).map((k) => [k, true]));
}

/**
 * Send what this request traced before it ends. A serverless function can be frozen as soon as it
 * returns, taking queued spans with it. Never throws.
 */
export async function flushTracing(): Promise<void> {
  await tracingProcessor?.forceFlush().catch(() => {});
}
