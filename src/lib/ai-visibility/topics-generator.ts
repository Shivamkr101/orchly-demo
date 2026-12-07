/**
 * Topic, competitor and prompt generation for onboarding and the prospecting tool. The caller supplies
 * the page content it already scraped, so it is not paid for twice. Modes, one model call each: full (3
 * topics with competitors and 5 prompts), topics-only (4-5 topics), prompts-only (5-10 for one topic),
 * prompts-batch (5-10 for each of several chosen topics).
 */
import { generateText, Output } from 'ai';
import { z } from 'zod';
import { gatewayOptions } from '@/lib/ai/gateway';
import { languageModel } from '@/lib/ai/models';
import { recordModelUsage } from '@/lib/services/ai-usage-logger';
import { log } from '@/lib/log';
import { buildSystemPrompt, buildUserPrompt } from './topics-prompts';

import { dedupeCompetitors } from './topics-content';
import type { Db } from '@/lib/supabase/db';

export { extractRelevantContent, extractHeadings, extractFirstSections, dedupeCompetitors } from './topics-content';

const TOPICS_MODES = ['full', 'topics-only', 'prompts-only', 'prompts-batch'] as const;
export type TopicsMode = (typeof TOPICS_MODES)[number];

/*
 * The mini model serves the two modes where speed matters most; gpt-4o stays on the modes where
 * prompt quality is what the user sees first.
 */
const FAST_MODEL = 'openai/gpt-5-mini';
const QUALITY_MODEL = 'openai/gpt-4o';


const PromptSchema = z.object({
  text: z.string(),
  type: z.enum(['recommendation', 'comparison', 'competitor', 'non-branded', 'branded', 'informational']),
  priority: z.enum(['high', 'medium', 'low']),
  expectedVisibility: z.enum(['high', 'medium', 'low']),
});

const CompetitorSchema = z.object({
  name: z.string(),
  domain: z.string(),
});

const FullSchema = z.object({
  topics: z.array(z.object({
    name: z.string(),
    description: z.string(),
    competitorBrands: z.array(CompetitorSchema),
    prompts: z.array(PromptSchema),
  })),
});

const TopicsOnlySchema = z.object({
  topics: z.array(z.object({
    name: z.string(),
    description: z.string(),
    competitorBrands: z.array(CompetitorSchema),
  })),
});

const PromptsOnlySchema = z.object({
  prompts: z.array(PromptSchema),
});

const PromptsBatchSchema = z.object({
  topics: z.array(z.object({
    name: z.string(),
    prompts: z.array(PromptSchema),
  })),
});

type GeneratedPrompt = z.infer<typeof PromptSchema>;
export type CompetitorBrand = z.infer<typeof CompetitorSchema>;
type FullTopic = z.infer<typeof FullSchema>['topics'][number];
type TopicWithCompetitors = z.infer<typeof TopicsOnlySchema>['topics'][number];
type BatchTopic = z.infer<typeof PromptsBatchSchema>['topics'][number];


export interface SelectedTopic {
  name: string;
  description?: string | null;
}

export interface GenerateTopicsInput {
  url: string;
  workspaceId: string;
  /** Resolved from the workspace when omitted. */
  organizationId?: string | null;
  userId?: string | null;
  companyName?: string | null;
  mode?: TopicsMode;
  /** prompts-only */
  topicName?: string | null;
  topicDescription?: string | null;
  /** prompts-batch */
  selectedTopics?: SelectedTopic[] | null;
  /** Required for full and topics-only. */
  scrapedContent?: string | null;
  /** ISO 639-1 */
  language?: string;
  /** ISO 3166-1 alpha-2 */
  country?: string;
}

export type GenerateTopicsResult =
  | {
      success: true;
      mode: 'full';
      topics: FullTopic[];
      competitors: CompetitorBrand[];
      scrapedContent: string;
      message: string;
      metadata: { totalTopics: number; totalPrompts: number; totalCompetitors: number; domain: string };
    }
  | {
      success: true;
      mode: 'topics-only';
      topics: TopicWithCompetitors[];
      competitors: CompetitorBrand[];
      scrapedContent: string;
      message: string;
      metadata: { totalTopics: number; totalCompetitors: number; domain: string };
    }
  | {
      success: true;
      mode: 'prompts-only';
      prompts: GeneratedPrompt[];
      topicName: string;
      message: string;
      metadata: { totalPrompts: number; domain: string };
    }
  | {
      success: true;
      mode: 'prompts-batch';
      topics: BatchTopic[];
      message: string;
      metadata: { totalTopics: number; totalPrompts: number; domain: string };
    };

/** A request that cannot be served as sent. The route maps it to a 400. */
export class TopicsInputError extends Error {}

/** Returns the reason a request is invalid, or null when it is fine. */
export function validateTopicsInput(input: Partial<GenerateTopicsInput>): string | null {
  const mode = input.mode ?? 'full';
  if (!input.url) return 'URL is required';
  if (!(TOPICS_MODES as readonly string[]).includes(mode)) return `Unknown mode: ${mode}`;
  if ((mode === 'full' || mode === 'topics-only') && !input.scrapedContent) {
    return 'scrapedContent is required for this mode';
  }
  if (mode === 'prompts-only' && !input.topicName) return 'topicName is required when mode is prompts-only';
  if (mode === 'prompts-batch' && (!Array.isArray(input.selectedTopics) || input.selectedTopics.length === 0)) {
    return 'selectedTopics array is required when mode is prompts-batch';
  }
  return null;
}


/**
 * Generate topics and/or prompts. `db` must be able to write usage_events (the service-role client,
 * or a user client whose RLS allows the insert).
 *
 * Throws TopicsInputError for a request that cannot be served, and passes model errors through.
 */
export async function generateTopics(db: Db, input: GenerateTopicsInput): Promise<GenerateTopicsResult> {
  const invalid = validateTopicsInput(input);
  if (invalid) throw new TopicsInputError(invalid);

  const mode: TopicsMode = input.mode ?? 'full';
  const language = input.language || 'en';
  const country = input.country || 'US';
  const selectedTopics = input.selectedTopics ?? [];
  const scrapedContent = input.scrapedContent || '';

  const formattedUrl = /^https?:\/\//.test(input.url) ? input.url : `https://${input.url}`;
  let domain: string;
  try {
    domain = new URL(formattedUrl).hostname.replace('www.', '');
  } catch {
    throw new TopicsInputError('URL is invalid');
  }

  const prompt = buildUserPrompt({
    mode,
    companyName: input.companyName,
    formattedUrl,
    domain,
    scrapedContent,
    topicName: input.topicName,
    topicDescription: input.topicDescription,
    selectedTopics,
  });

  const fast = mode === 'topics-only' || mode === 'prompts-batch';
  const modelId = fast ? FAST_MODEL : QUALITY_MODEL;

  /** One structured call for this mode's schema, metered before it returns. */
  const run = async <T>(schema: z.ZodType<T>): Promise<T> => {
    const startedAt = Date.now();
    const result = await generateText({
      model: languageModel(modelId),
      providerOptions: { gateway: gatewayOptions({ feature: 'topics-generator', workspaceId: input.workspaceId }) },
      output: Output.object({ schema }),
      instructions: buildSystemPrompt(country, language),
      prompt,
      maxOutputTokens: fast ? 4096 : 8192,
      // gpt-5-mini is a reasoning model and rejects temperature.
      ...(fast ? {} : { temperature: 0.7 }),
    });

    // Awaited: a serverless response that returns first loses the metering write.
    await recordModelUsage(db, result, {
      workspace_id: input.workspaceId,
      organization_id: input.organizationId ?? null,
      user_id: input.userId ?? null,
      feature: 'topics-generator',
      action_type: 'chat-completion',
      model: modelId,
      started_at: startedAt,
      duration_ms: Date.now() - startedAt,
      request_metadata: { mode, url: input.url },
    });
    return result.output;
  };

  if (mode === 'prompts-batch') {
    const { topics } = await run(PromptsBatchSchema);
    logBatchMismatches(selectedTopics, topics);
    const totalPrompts = topics.reduce((sum, t) => sum + t.prompts.length, 0);
    return {
      success: true,
      mode,
      topics,
      message: `Generated prompts for ${topics.length} topics`,
      metadata: { totalTopics: topics.length, totalPrompts, domain },
    };
  }

  if (mode === 'prompts-only') {
    const { prompts } = await run(PromptsOnlySchema);
    const topicName = input.topicName as string;
    return {
      success: true,
      mode,
      prompts,
      topicName,
      message: `Generated ${prompts.length} prompts for ${topicName}`,
      metadata: { totalPrompts: prompts.length, domain },
    };
  }

  if (mode === 'topics-only') {
    const { topics } = await run(TopicsOnlySchema);
    const competitors = dedupeCompetitors(topics);
    return {
      success: true,
      mode,
      topics,
      competitors,
      scrapedContent,
      message: 'AI topics and competitors generated successfully',
      metadata: { totalTopics: topics.length, totalCompetitors: competitors.length, domain },
    };
  }

  const { topics } = await run(FullSchema);
  const competitors = dedupeCompetitors(topics);
  return {
    success: true,
    mode: 'full',
    topics,
    competitors,
    scrapedContent,
    message: 'AI topics and prompts generated successfully',
    metadata: {
      totalTopics: topics.length,
      totalPrompts: topics.reduce((sum, t) => sum + t.prompts.length, 0),
      totalCompetitors: competitors.length,
      domain,
    },
  };
}

/** The model is told to keep batch topic names verbatim; say so in the logs when it does not. */
function logBatchMismatches(requested: SelectedTopic[], received: BatchTopic[]): void {
  const requestedNames = new Set(requested.map((t) => t.name));
  const receivedNames = new Set(received.map((t) => t.name));
  const missing = requested.filter((t) => !receivedNames.has(t.name)).map((t) => t.name);
  const renamed = received.filter((t) => !requestedNames.has(t.name)).map((t) => t.name);
  if (missing.length || renamed.length) {
    log.warn('topics-generator: batch topic mismatch', { missing, renamed, requested: requested.length, received: received.length });
  }
  const empty = received.filter((t) => t.prompts.length === 0).map((t) => t.name);
  if (empty.length) log.warn('topics-generator: batch topics with no prompts', { topics: empty });
}
