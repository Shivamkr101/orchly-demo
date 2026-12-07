/**
 * Claude, answered by the model through AI Gateway rather than scraped: there is no consumer Claude
 * surface to scrape. With web search on (the default) it searches with Anthropic's own web search
 * tool, as claude.ai does, and the pages it used come back as structured sources.
 */
import { generateText, isStepCount } from 'ai';
import { anthropic } from '@ai-sdk/anthropic';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel, servesVendor } from '@/lib/ai/models';
import { recordModelUsage, getOrgIdFromWorkspace } from '@/lib/services/ai-usage-logger';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';
import { extractCitationsFromSources, extractCitationsFromText } from './brightdata-parse';
import { createEmptyResult, type PromptExecutionContext, type PromptInput, type PromptOutcome } from './brightdata-results';

const logger = log.child({ route: 'brightdata' });

/**
 * The model tracked as "Claude". Haiku 5.5, not Sonnet 5: tracked prompts run every day for every
 * workspace, and Sonnet 5 cost about $0.07 a prompt against Haiku's $0.013 on the same answer, the
 * same brands and the same sources. Most of Haiku's cost is the $0.01 search fee.
 */
const CLAUDE_TRACKING_MODEL = 'anthropic/claude-haiku-5.5';

async function runOne(
  promptData: PromptInput,
  ctx: PromptExecutionContext | undefined,
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
): Promise<PromptOutcome> {
  const originalPrompt = promptData.prompt;
  const promptStartTime = Date.now();
  try {
    // An answer from a stand-in model would be stored as Claude's, so this engine only runs on Claude.
    if (!servesVendor('anthropic')) throw new Error('The Claude engine needs AI Gateway or ANTHROPIC_API_KEY.');
    const result = await generateText({
      model: languageModel(CLAUDE_TRACKING_MODEL),
      providerOptions: gatewayOptions({ feature: ctx?.feature ?? 'prompt-tracking', workspaceId: ctx?.workspaceId }),
      prompt: promptData.additionalPrompt ? `${promptData.prompt}\n\n${promptData.additionalPrompt}` : promptData.prompt,
      maxOutputTokens: 4000,
      ...(promptData.webSearch !== false
        ? {
            tools: {
              /*
               * The plain search, not webSearch_20260209 or later. Those filter results by running
               * code, about nine code steps a prompt, and every step re-reads the whole context:
               * 77k input tokens and $0.196 a prompt on Sonnet 5, against 23k and $0.07 here.
               * Each extra search re-reads every result gathered so far, so one is the cap.
               */
              web_search: anthropic.tools.webSearch_20250305({
                maxUses: 1,
                ...(promptData.country ? { userLocation: { type: 'approximate' as const, country: promptData.country } } : {}),
              }),
            },
            stopWhen: isStepCount(5),
          }
        : {}),
    });
    const executionDurationMs = Date.now() - promptStartTime;
    const responseText = result.text;

    // The searches Claude actually ran, which is what explains a call's cost.
    const webSearches = (result.steps ?? []).flatMap((s) => s.content ?? [])
      .filter((part) => part?.type === 'tool-call' && part.toolName === 'web_search').length;

    // Awaited: an unawaited insert is routinely lost when a serverless handler returns.
    if (!ctx?.workspaceId) {
      void logger.error('Claude call has no workspace context; model cost unmetered', undefined, { prompt: originalPrompt.slice(0, 80) });
    } else {
      const orgId = await getOrgIdFromWorkspace(supabaseAdmin, ctx.workspaceId);
      if (orgId) {
        await recordModelUsage(supabaseAdmin, result, {
          organization_id: orgId,
          workspace_id: ctx.workspaceId,
          feature: ctx.feature ?? 'prompt-tracking',
          action_type: 'chat-completion',
          model: CLAUDE_TRACKING_MODEL,
          duration_ms: executionDurationMs,
          request_metadata: { prompt_id: ctx.promptId, web_searches: webSearches, sources: result.sources.length },
        });
      } else {
        void logger.error('No org for workspace; prompt-tracking call unmetered', undefined, { workspace_id: ctx.workspaceId });
      }
    }

    // The pages Claude's own search used, else any links it wrote into the answer.
    const citations = result.sources.length
      ? extractCitationsFromSources(result.sources)
      : extractCitationsFromText(responseText);

    return {
      prompt: originalPrompt,
      result: {
        response: responseText,
        citations,
        metadata: {
          model: 'claude',
          executionDurationMs,
          method: 'api',
          provider: 'gateway',
          timestamp: new Date().toISOString(),
          // The call's cost is recorded in usage_events above, per generation.
          cost: 0,
          rawResponse: { model: CLAUDE_TRACKING_MODEL, usage: result.usage },
        },
      },
      error: undefined,
    };
  } catch (error) {
    logger.warn(`Claude error for prompt "${originalPrompt.substring(0, 50)}..."`, { err: error });
    return {
      prompt: originalPrompt,
      result: createEmptyResult(Date.now() - promptStartTime, 'claude'),
      error: `Claude execution failed: ${errorMessage(error)}`,
    };
  }
}

export async function executeClaudeBatch(
  prompts: PromptInput[],
  startTime: number,
  executionContext?: PromptExecutionContext[],
): Promise<PromptOutcome[]> {
  const supabaseAdmin = getSupabaseAdmin();
  return Promise.all(prompts.map((p, index) => runOne(p, executionContext?.[index], supabaseAdmin)))
    .catch((error) => {
      void logger.error('Claude batch execution failed', error);
      return prompts.map((p) => ({
        prompt: p.prompt,
        result: createEmptyResult(Date.now() - startTime, 'claude'),
        error: errorMessage(error),
      }));
    });
}
