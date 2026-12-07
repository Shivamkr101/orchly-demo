/**
 * The model an agent turn runs on, and the per-call settings that go with it. Chat and background
 * runs both build their model call here, so the two cannot drift.
 */
import type { LanguageModel } from 'ai';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel } from '@/lib/ai/models';
import type { UsageFeature } from '@/lib/services/usage-features';
import { modelSpec } from './models';

export type AgentSurface = 'chat' | 'run';

/**
 * How a model finds the tools that are kept out of its context until needed (engine/domains.ts
 * decides which). Every model searches; the search differs.
 *
 * - 'anthropic': Anthropic's own search, run on their side. Found tools are added without changing
 *   the tool list the request started with, so the prompt cache survives a search.
 * - 'sdk': the AI SDK's search, for every other provider. Found tools join the tool list on the next
 *   step, which costs that provider its cached prefix once. Still far cheaper, and better at picking,
 *   than sending all ~95 tools on every call.
 */
export type ToolSearchKind = 'anthropic' | 'sdk';
export const toolSearchKind = (modelId: string): ToolSearchKind =>
  modelSpec(modelId)?.provider === 'anthropic' ? 'anthropic' : 'sdk';

export interface AgentModelCall {
  model: LanguageModel;
  providerOptions: ReturnType<typeof gatewayOptions> & { anthropic?: { thinking: { type: 'adaptive'; display: 'summarized' } } };
  /**
   * Chat asks models declared with an effort (models.ts) to reason less: measured on the eval suite
   * (Sonnet 5, 34 scenarios), 'low' answered all 34 with the first words at 14s
   * against 18s, while turning reasoning off lost four scenarios. Background runs keep the model's
   * default: nobody is waiting on them, so there is no speed to buy with less thinking.
   */
  reasoning?: 'low';
  /** Kept per conversation or run, so repeated calls land where their prompt cache lives. */
  headers: Record<string, string>;
  toolSearch: ToolSearchKind;
}

export function agentModelCall(
  modelId: string,
  opts: { surface: AgentSurface; feature: UsageFeature; workspaceId: string; sessionId?: string | null; retry?: boolean },
): AgentModelCall {
  const spec = modelSpec(modelId);
  return {
    model: languageModel(modelId),
    /*
     * Caching: every step of an agent loop re-sends the previous step's prompt plus a little more,
     * so the cache is read on almost every call. Gateway places Anthropic's markers (on the newest
     * message, and on the stable prefix before the latest user message); other providers cache
     * implicitly and are left unchanged.
     */
    providerOptions: {
      ...gatewayOptions(
      { feature: opts.feature, workspaceId: opts.workspaceId },
      /*
       * Runs prefer the fastest provider. A retry does not: retrying a first-chunk timeout on the same
       * routing lands on the same stalled provider until every attempt times out, so a retry lets
       * Gateway pick by its default order instead.
       */
      { routing: opts.surface === 'run' && !opts.retry ? 'throughput' : 'default', caching: true },
      ),
      /*
       * Claude's thinking comes back OMITTED unless asked for: reasoning parts arrive with no text.
       * Every surface asks for the summarized display, runs included, though nobody reads a run live.
       * The AI SDK counts only a part with text as a chunk (MODEL_TIMEOUT), so omitted thinking is
       * silence: a hard turn (the fix pass after a low draft score) thought for over two minutes, hit
       * the first-chunk deadline on every retry, and failed runs whose article was already saved.
       * Summaries arrive while it thinks, so only a dead connection goes quiet. Billing is the same:
       * full thinking tokens are charged whether shown or not.
       */
      ...(spec?.provider === 'anthropic'
        ? { anthropic: { thinking: { type: 'adaptive' as const, display: 'summarized' as const } } }
        : {}),
    },
    ...(opts.surface === 'chat' && spec?.effort === 'low' ? { reasoning: 'low' as const } : {}),
    headers: opts.sessionId ? { 'x-session-affinity': opts.sessionId } : {},
    toolSearch: toolSearchKind(modelId),
  };
}
