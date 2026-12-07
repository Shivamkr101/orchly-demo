/** Prompt Discovery as an operation: prompts and topics worth tracking, from real search demand. */
import { z } from 'zod';
import { runDiscovery } from '@/lib/prompt-discovery';
import { checkSpendLimit, spendLimitMessage } from '@/lib/rate-limit/spend';
import { defineOp } from './define';
import { OpError } from './types';

export const researchPromptsOp = defineOp({
  name: 'research_prompts',
  title: 'Find prompts to track',
  // Not a read: it runs a model over search demand for up to two minutes, so it asks first in chat.
  risk: 'spend',
  access: 'ai_visibility',
  cost: 20,
  credits: { feature: 'web-search', estimate: 20 },
  description:
    'Prompts (or topics) worth tracking, from real demand: Search Console queries, Bing, AI fan-outs and Reddit questions. Nothing is saved; add the ones wanted with manage_tracking (action add_prompts). Up to two minutes.',
  input: z.object({
    stage: z.enum(['prompts', 'topics']).default('prompts').describe('topics: suggest topics only'),
    count: z.number().int().min(1).max(100).optional(),
    branded_share: z.number().min(0).max(1).optional().describe('Share of branded prompts, 0 to 1'),
    intent_mix: z.object({ informational: z.number(), commercial: z.number(), transactional: z.number() }).partial().optional().describe('Share per intent, e.g. { "commercial": 0.5, "informational": 0.5 }'),
    topics: z.array(z.object({ id: z.string().optional(), name: z.string() })).max(12).optional(),
    topic_count: z.number().int().min(1).max(12).optional(),
    markets: z.array(z.object({ country: z.string(), language: z.string() })).max(5).optional(),
    personas: z.array(z.string()).max(8).optional(),
    context: z.string().max(2000).optional(),
  }),
  page: '/ai-visibility/prompts',
  execute: async (input, ctx) => {
    const cap = await checkSpendLimit(input.stage === 'topics' ? 'prompt_topics' : 'prompt_research', { userId: null, workspaceId: ctx.workspaceId });
    if (!cap.ok) throw new OpError('quota_exceeded', spendLimitMessage(cap));
    const { timingsMs: _t, ...result } = await runDiscovery(ctx.db, {
      workspaceId: ctx.workspaceId, stage: input.stage, count: input.count, brandedShare: input.branded_share, intentMix: input.intent_mix,
      topics: input.topics, topicCount: input.topic_count, markets: input.markets, personas: input.personas, context: input.context,
    });
    return result as Record<string, unknown>;
  },
});
