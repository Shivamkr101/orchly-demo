import { NextResponse } from 'next/server';
import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { addPrompt, TrackingError } from '@/lib/tracking';
import { parsePromptFilter, applyPromptFilter, hasPromptFilter, NO_PROMPTS_ID } from '@/lib/ai-visibility/prompt-tags';
import { splitPromptMetrics, enrichPrompt, type PromptMetrics } from '@/lib/ai-visibility/prompt-metrics';
import { ownBrandOf, brandByDomain, previousWindow, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';
import { utcDay } from '@/lib/dates/utc';

/**
 * The ai_prompts columns the prompt list returns. Scheduler internals (lock, retry and pause
 * bookkeeping, schedule_config) are not read by any client and stay out of the payload.
 */
const PROMPT_COLUMNS = 'id, workspace_id, topic_id, prompt_text, priority, enabled, total_executions, created_at, updated_at, frequency, next_run_at, last_run_at, target_models, country, countries, tag_ids, branding, branding_source, intent, intent_source';

/**
 * GET /api/ai-visibility/prompts?workspace_id= | workspace_slug=: the workspace's prompts,
 * each with its metrics for the window. The prompt rows are always live; the per-prompt metrics view
 * is cached whole under the 'visibility' data version, keyed by the filter rather than the prompt ids.
 * metrics=0 returns the rows alone, for Settings and CSV import.
 */
export const GET = route({}, async ({ req, db, workspaceId, ws, time }) => {
  const searchParams = req.nextUrl.searchParams;
  const topicId = searchParams.get('topic_id');
  const model = searchParams.get('model');
  const startDateParam = searchParams.get('start_date');
  const endDateParam = searchParams.get('end_date');
  const brandDomainParam = searchParams.get('brand_domain'); // view as this brand instead of the own brand
  const withMetrics = searchParams.get('metrics') !== '0';

  const topicIds = topicId ? topicId.split(',').filter(Boolean) : [];
  const promptFilter = parsePromptFilter(searchParams);

  let promptsQuery = db
    .from('ai_prompts')
    .select(`${PROMPT_COLUMNS}, ai_topics ( id, name, workspace_id )`)
    .eq('workspace_id', workspaceId)
    .order('priority', { ascending: true });
  promptsQuery = applyPromptFilter(promptsQuery, promptFilter);
  if (topicIds.length) promptsQuery = promptsQuery.in('topic_id', topicIds);
  const promptsP = time('prompts', Promise.resolve(promptsQuery));
  const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

  if (!withMetrics) {
    const { data, error } = await promptsP;
    if (error) throw error;
    return NextResponse.json({ prompts: data ?? [] }, noStore);
  }

  // Defaults to the last 30 days.
  let startDate: string;
  let endDate: string;
  if (startDateParam && endDateParam) {
    startDate = startDateParam.split('T')[0];
    endDate = endDateParam.split('T')[0];
  } else {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    startDate = utcDay(thirtyDaysAgo);
    endDate = utcDay();
  }
  // Comparison window: same length, ending the day before the selected one (same scan, `_prev`).
  const prev = previousWindow(startDate, endDate);

  // Every per-prompt metric is for this brand.
  const targetBrand = brandDomainParam ? brandByDomain(ws, brandDomainParam) : ownBrandOf(ws);
  const targetBrandId: string | null = targetBrand?.id || null;
  const platformArr = filterValue(model) ? [model!] : undefined;
  const filtered = hasPromptFilter(promptFilter);

  const [promptsRes, metrics] = await Promise.all([
    promptsP,
    time('view', withViewCache<PromptMetrics>({
      workspaceId,
      domain: 'visibility',
      view: 'ai-prompt-metrics:v1',
      params: { from: startDate, to: endDate, platform: platformArr ?? null, brand: targetBrandId, filter: filtered ? promptFilter : null, topics: topicIds },
      ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
      isEmpty: (v) => !Object.keys(v.byPrompt).length,
      compute: async () => {
        // Only the topic-level sentiment depends on which prompts a filter selects.
        const selected = filtered ? ((await promptsP).data ?? []).map((p) => p.id) : undefined;
        const rows = await queryPipe('prompt_metrics', {
          workspace_id: workspaceId, date_from: startDate, date_to: endDate, platform: platformArr,
          prev_date_from: prev.from, prev_date_to: prev.to,
          ...(targetBrandId ? { brand_id: targetBrandId } : {}),
          ...(selected ? { topic_prompt_ids: selected.length ? selected : [NO_PROMPTS_ID] } : {}),
        });
        return splitPromptMetrics(rows);
      },
    })),
  ]);
  if (promptsRes.error) throw promptsRes.error;

  const enrichedPrompts = (promptsRes.data ?? []).map((prompt) => enrichPrompt(prompt, metrics));
  return NextResponse.json({ prompts: enrichedPrompts }, noStore);
});

/** POST /api/ai-visibility/prompts  { topic_id, prompt_text, ... }: add one prompt to a topic. */
export const POST = route({
  row: { table: 'ai_topics', param: 'topic_id' },
  body: z.object({
    topic_id: z.string(),
    prompt_text: z.string().optional(),
    priority: z.number().optional().catch(undefined),
    country: z.string().optional().catch(undefined),
    target_models: z.array(z.string()).nullish().catch(undefined),
    enabled: z.boolean().optional().catch(undefined),
  }),
}, async ({ body, db, workspaceId }) => {
  if (!body.prompt_text) throw new RouteError(400, 'topic_id and prompt_text are required');
  // The plan limit, entitled platforms and defaults live in lib/tracking, shared with the public API
  // and the agent tools.
  try {
    const { prompt } = await addPrompt(db, {
      workspaceId, topic: body.topic_id, promptText: body.prompt_text,
      country: body.country, priority: body.priority, enabled: body.enabled, targetModels: body.target_models,
    });
    return { prompt };
  } catch (e) {
    if (e instanceof TrackingError) {
      throw new RouteError(e.code === 'limit_reached' ? 403 : e.code === 'not_found' ? 404 : 400, e.message, e.code);
    }
    throw e;
  }
});
