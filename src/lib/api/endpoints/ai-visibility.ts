// AI visibility: how the brand shows up in AI answers, and what the workspace tracks to measure it.
//
// Reads come from the AI visibility metrics source (lib/metrics, one path per view) and the shared ranking
// and response readers; every change to prompts, topics and competitors is an operation (lib/ops),
// the same one the app's pages and the agent run.
import { z } from 'zod';
import { getBrandRankings } from '@/lib/ai-visibility/brand-rankings';
import {
  addPromptsOp, updatePromptsOp, deletePromptsOp,
  listPromptsOp, listTagsOp, createTagOp, updateTagOp, deleteTagOp, tagPromptsOp, listTopicsOp, createTopicOp, updateTopicOp, deleteTopicsOp,
  listCompetitorsOp, discoverCompetitorsOp, addCompetitorsOp, updateCompetitorOp, removeCompetitorsOp,
} from '@/lib/ops/tracking';
import { endpoint, dateRange, aiFilters, uuid, type Endpoint } from '../define';
import { listShape, metricsEndpoint, opEndpoint, opInput } from '../adapters';
import { researchPromptsOp } from '@/lib/ops/prompt-discovery';
import { aiVisibilityMetricsOp } from '@/lib/ops/metrics';
import { commonFilters, periodFrom, periodView, resolvePromptIds } from '../params';
import { inspectAnswerOp, listAnswersOp } from '@/lib/ops/records/answers';

const VIS = 'AI visibility';
const CONF = 'Tracking setup';

const dates = { date_from: dateRange.start_date, date_to: dateRange.end_date };

export const aiVisibilityEndpoints: Endpoint[] = [
  endpoint({
    id: 'getBrandRankings',
    method: 'GET',
    path: '/ai-visibility/rankings',
    tag: VIS,
    summary: 'Every tracked brand ranked per topic, platform or prompt, with the previous period',
    description: 'The Performance Matrix: for each topic (or platform, or prompt), each tracked brand\'s visibility, position and mentions, now and in the previous period of the same length.',
    kind: 'read',
    scope: 'analytics:read',
    input: z.object({ dimension: z.enum(['topic', 'platform', 'prompt']).default('topic'), ...dates, platform: aiFilters.platform, topic_id: aiFilters.topic_id, tag_id: aiFilters.tag_id, branding: aiFilters.branding, intent: aiFilters.intent }),
    handler: async (input, ctx) => {
      const period = periodFrom(ctx.params);
      const promptIds = await resolvePromptIds(ctx.db, ctx.workspaceId, ctx.params);
      const filters = commonFilters(ctx.params);
      const rankings = await getBrandRankings({
        admin: ctx.db, workspaceId: ctx.workspaceId, dimension: input.dimension,
        startDate: period.from, endDate: period.to,
        platform: filters.platform?.join(',') ?? null, topicId: filters.topic_id?.join(',') ?? null, promptIds,
      });
      return { period: periodView(period), ...rankings };
    },
  }),

  metricsEndpoint(aiVisibilityMetricsOp, {
    id: 'getAiVisibility',
    method: 'GET',
    path: '/ai-visibility/{metric}',
    tag: VIS,
    summary: 'AI visibility by metric: overview, timeseries, leaderboard, platforms, topics, prompts, citations, sentiment, perception, fact check, mentions, fan-outs, changes',
    scope: 'analytics:read',
  }),

  opEndpoint(listAnswersOp, {
    id: 'listResponses',
    method: 'GET',
    path: '/responses',
    tag: VIS,
    summary: 'AI answers collected for tracked prompts, newest first',
    scope: 'analytics:read',
    shape: listShape('responses'),
  }),

  opEndpoint(inspectAnswerOp, {
    id: 'getResponse',
    method: 'GET',
    path: '/responses/{id}',
    tag: VIS,
    summary: 'One AI answer in full: text, brands named (rank, sentiment) and sources cited',
    scope: 'analytics:read',
  }),

  // prompts

  opEndpoint(listPromptsOp, {
    id: 'listPrompts',
    method: 'GET',
    path: '/prompts',
    tag: CONF,
    summary: 'Tracked prompts, with their topic, tags, labels, country and platforms',
    scope: 'content:read',
    input: opInput(listPromptsOp).omit({ topic: true }).extend({ topic_id: z.string().optional() }),
    map: ({ topic_id, ...i }: Record<string, unknown>) => ({ limit: 100, ...i, ...(topic_id ? { topic: topic_id } : {}) }),
    shape: (out) => listShape('prompts')({ ...out, rows: out.rows.map(({ text, ...p }) => ({ prompt_text: text, ...p })) }),
  }),

  opEndpoint(addPromptsOp, {
    id: 'createPrompts',
    method: 'POST',
    path: '/prompts',
    tag: CONF,
    summary: 'Track prompts (1 to 100 per call) under topics; new topic names are created',
    description: 'Duplicates of prompts already tracked are skipped and reported. The plan\'s prompt limit applies to the whole batch. Country defaults to the one the workspace already tracks in; platforms default to every engine on the plan and are never widened past it.',
    scope: 'content:write',
    cost: 2,
    status: 201,
  }),

  opEndpoint(updatePromptsOp, {
    id: 'updatePrompts',
    method: 'PATCH',
    path: '/prompts',
    tag: CONF,
    summary: 'Apply one change to many prompts: pause/resume, move topic, country, priority, platforms',
    scope: 'content:write',
    cost: 2,
  }),

  opEndpoint(updatePromptsOp, {
    id: 'updatePrompt',
    method: 'PATCH',
    path: '/prompts/{id}',
    tag: CONF,
    summary: 'Change one prompt (including its text)',
    scope: 'content:write',
    input: opInput(updatePromptsOp).omit({ ids: true }).extend({ id: uuid() }),
    map: ({ id, ...rest }) => ({ ...rest, ids: [id] }),
  }),

  opEndpoint(deletePromptsOp, {
    id: 'deletePrompts',
    method: 'DELETE',
    path: '/prompts',
    tag: CONF,
    summary: 'Stop tracking and delete prompts by id (body: { ids })',
    scope: 'content:write',
  }),

  opEndpoint(deletePromptsOp, {
    id: 'deletePrompt',
    method: 'DELETE',
    path: '/prompts/{id}',
    tag: CONF,
    summary: 'Stop tracking and delete one prompt',
    scope: 'content:write',
    input: z.object({ id: uuid() }),
    map: ({ id }) => ({ ids: [id] }),
  }),

  opEndpoint(researchPromptsOp, {
    id: 'researchPrompts',
    method: 'POST',
    path: '/prompts/research',
    tag: CONF,
    summary: 'Suggest prompts worth tracking from real search demand (nothing is saved)',
    description: 'Drawn from Search Console queries, Bing, AI fan-outs and Reddit questions. Returns suggestions; add the ones you want with POST /v1/prompts. Takes up to two minutes.',
    scope: 'content:write',
  }),

  // topics

  opEndpoint(listTopicsOp, { id: 'listTopics', method: 'GET', path: '/topics', tag: CONF, summary: 'Topics (the groups prompts belong to)', scope: 'content:read', shape: (o) => ({ topics: o.rows }) }),
  opEndpoint(createTopicOp, { id: 'createTopic', method: 'POST', path: '/topics', tag: CONF, summary: 'Create a topic', scope: 'content:write', status: 201 }),
  opEndpoint(updateTopicOp, {
    id: 'updateTopic', method: 'PATCH', path: '/topics/{id}', tag: CONF, summary: 'Rename, describe, or switch a topic on or off', scope: 'content:write',
    input: opInput(updateTopicOp).omit({ topic: true }).extend({ id: z.string() }),
    map: ({ id, ...rest }) => ({ ...rest, topic: id }),
  }),
  opEndpoint(deleteTopicsOp, {
    id: 'deleteTopic', method: 'DELETE', path: '/topics/{id}', tag: CONF, summary: 'Delete a topic and its prompts', scope: 'content:write',
    input: z.object({ id: z.string() }),
    map: ({ id }) => ({ topics: [id] }),
  }),

  // tags

  opEndpoint(listTagsOp, { id: 'listTags', method: 'GET', path: '/tags', tag: CONF, summary: 'Prompt tags', scope: 'content:read', shape: (o) => ({ tags: o.rows }) }),
  opEndpoint(createTagOp, { id: 'createTag', method: 'POST', path: '/tags', tag: CONF, summary: 'Create a prompt tag', scope: 'content:write', status: 201 }),
  opEndpoint(updateTagOp, { id: 'updateTag', method: 'PATCH', path: '/tags/{id}', tag: CONF, summary: 'Rename or recolour a tag', scope: 'content:write' }),
  opEndpoint(deleteTagOp, { id: 'deleteTag', method: 'DELETE', path: '/tags/{id}', tag: CONF, summary: 'Delete a tag (prompts keep running)', scope: 'content:write' }),
  opEndpoint(tagPromptsOp, { id: 'assignTags', method: 'POST', path: '/tags/assign', tag: CONF, summary: 'Add or remove tags on prompts, or set their tags outright', scope: 'content:write' }),

  // competitors

  opEndpoint(listCompetitorsOp, {
    id: 'listCompetitors', method: 'GET', path: '/competitors', tag: CONF, summary: 'Tracked competitors, with domains and aliases', scope: 'content:read',
    shape: (o) => ({ competitors: o.rows }),
  }),
  opEndpoint(discoverCompetitorsOp, {
    id: 'suggestCompetitors', method: 'GET', path: '/competitors/suggestions', tag: CONF,
    summary: 'Brands AI answers mention that are not tracked yet, most mentioned first', scope: 'analytics:read',
    shape: (o) => ({ candidates: o.rows }),
  }),
  opEndpoint(addCompetitorsOp, {
    id: 'createCompetitors', method: 'POST', path: '/competitors', tag: CONF, summary: 'Track competitors (1 to 50 per call)', scope: 'content:write', cost: 2, status: 201,
  }),
  opEndpoint(updateCompetitorOp, {
    id: 'updateCompetitor', method: 'PATCH', path: '/competitors/{id}', tag: CONF, summary: 'Edit a competitor\'s name, domain, aliases or alias domains', scope: 'content:write', cost: 1,
    input: opInput(updateCompetitorOp).omit({ competitor: true }).extend({ id: z.string() }),
    map: ({ id, ...rest }) => ({ ...rest, competitor: id }),
  }),
  opEndpoint(removeCompetitorsOp, {
    id: 'deleteCompetitor', method: 'DELETE', path: '/competitors/{id}', tag: CONF, summary: 'Stop tracking a competitor (history stays)', scope: 'content:write',
    input: z.object({ id: z.string() }),
    map: ({ id }) => ({ competitors: [id] }),
  }),
];
