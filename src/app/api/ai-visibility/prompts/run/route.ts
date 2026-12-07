/**
 * POST /api/ai-visibility/prompts/run { prompt_id? }: run one prompt now, or every enabled prompt
 * of the workspace when no id is given (the Settings "Run" and "Run all" buttons). One event per
 * prompt and model; `force` skips the executor's once-a-day dedupe, so both are rate-limited: one
 * prompt as a scrape, "Run all" by a per-workspace cooldown.
 */
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { limitSpend } from '@/lib/rate-limit/spend';
import { inngest } from '@/inngest/client';
import { BASE_PLATFORMS } from '@/lib/entitlements/platforms';

export const POST = route({
  body: z.object({ prompt_id: z.string().min(1).optional() }),
}, async ({ body, db, workspaceId, userId }) => {
  const limited = await limitSpend(body.prompt_id ? 'scrape' : 'prompt_run_all', { userId, workspaceId });
  if (limited) return limited;

  let query = db
    .from('ai_prompts')
    .select('id, workspace_id, topic_id, prompt_text, country, target_models')
    .eq('workspace_id', workspaceId);
  query = body.prompt_id ? query.eq('id', body.prompt_id) : query.eq('enabled', true);
  const { data: prompts, error } = await query;
  if (error) throw error;
  if (body.prompt_id && !prompts.length) throw new RouteError(404, 'Prompt not found');

  // The prompt's own models only; a topic's models are not a fallback. The executor takes one model per event.
  const events = prompts.flatMap((prompt) =>
    (prompt.target_models || [...BASE_PLATFORMS]).map((model) => ({
      name: 'ai-visibility/execute-single-v2' as const,
      data: {
        promptId: prompt.id,
        workspaceId: prompt.workspace_id,
        topicId: prompt.topic_id,
        promptText: prompt.prompt_text,
        country: prompt.country || 'US',
        model,
        priority: 1,
        force: true,
      },
    })),
  );
  if (events.length) await inngest.send(events);
  return { prompts: prompts.length, executions: events.length };
});
