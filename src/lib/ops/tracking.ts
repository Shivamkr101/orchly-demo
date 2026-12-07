/**
 * What the workspace tracks: AI-visibility prompts and topics, competitors, Reddit keywords. Every
 * operation here is available to the agent (tools/from-op.ts) and backs the app's own routes, so the
 * page, the public API and the agent apply the same rules.
 *
 * Batch-first on purpose: "add these twelve prompts" is one call and one approval card.
 */
import { z } from 'zod';
import { defineOp } from './define';
import { OpError } from './types';
import {
  addPrompts, updatePrompts, deletePrompts, listPrompts, listTopics, createTopic, updateTopic, deleteTopics, topicDeletionImpact,
  trackCompetitor, listCompetitors, resolveCompetitor, updateCompetitor, removeCompetitors, discoverCompetitors,
  addRedditKeywords, removeRedditKeywords, listRedditKeywords, promptLimit, redditKeywordLimit,
} from '@/lib/tracking';
import { ALL_PLATFORMS, PLATFORM_LABEL, allowedPlatforms, type Platform } from '@/lib/entitlements/platforms';
import { entitledPlatforms } from '@/lib/entitlements/server';
import { parsePromptFilter } from '@/lib/ai-visibility/prompt-tags';
import { listTags, createTag, updateTag, deleteTag, assignTags, TagError } from '@/lib/ai-visibility/prompt-tag-store';
import { decodeCursor, pageOf } from './paging';
import { LIMIT, type RecordPage } from './records/contract';
import type { Db } from '@/lib/supabase/db';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// prompts

/**
 * What a new prompt runs as when the request does not say: the country and the engines.
 *
 * Both decide what the workspace pays for and what the numbers mean, so neither is left to a silent
 * constant. The country is the one the workspace ALREADY tracks in, when it tracks in one: a UK
 * brand whose 80 prompts are all GB should not get two US prompts because the agent did not repeat
 * "UK". The engines are the plan's, which is what the Prompts page adds by default too.
 *
 * `settled` is false when the workspace does not answer the question (no prompts yet, or prompts
 * split across countries), which is when the agent is told to ask rather than pick.
 */
async function promptDefaults(db: Db, workspaceId: string, existing: { country: string | null }[]) {
  const tally: Record<string, number> = {};
  for (const p of existing) {
    const c = (p.country || 'US').toUpperCase();
    tally[c] = (tally[c] ?? 0) + 1;
  }
  const ranked = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  const entitled = await entitledPlatforms(db, workspaceId);
  return {
    country: ranked[0]?.[0] ?? 'US',
    countries: tally,
    settled: ranked.length === 1,
    engines: allowedPlatforms(null, entitled),
  };
}

const engineNames = (list: readonly string[]) => list.map((p) => PLATFORM_LABEL[p as Platform] ?? p).join(', ');

export const listPromptsOp = defineOp({
  name: 'list_prompts',
  title: 'List prompts',
  risk: 'read',
  access: 'ai_visibility',
  description:
    'Tracked prompts with topic, on/off, country, platforms, tags and labels, plus what a new prompt would run as. ' +
    'Check before adding prompts, and for ids to change. How prompts PERFORM is query_metrics (source ai_visibility).',
  input: z.object({
    topic: z.string().optional().describe('Name or id'),
    enabled: z.boolean().optional(),
    search: z.string().max(200).optional().describe('Words the prompt text contains'),
    tag_id: z.string().optional().describe('Tag id(s), comma-separated'),
    branding: z.string().optional().describe('branded, non_branded'),
    intent: z.string().optional().describe('informational, commercial, transactional'),
    ...LIMIT,
  }),
  execute: async ({ cursor, limit: rawLimit, tag_id, branding, intent, ...input }, ctx): Promise<RecordPage> => {
    const limit = rawLimit ?? 100;
    const filter = parsePromptFilter(new URLSearchParams(Object.entries({ tag_id, branding, intent }).filter(([, v]) => v) as [string, string][]));
    const bound = { k: 'prompts', ...input, tag_id, branding, intent };
    const after = decodeCursor(cursor, bound, 2);
    /*
     * A topic that does not exist is a note here, not an error: listing is read-only, and some
     * models (GPT-5 mini) fill the optional topic with a guess. The agent then gets every
     * prompt and the real topic names instead of a failed step. Changes (update, delete) stay strict.
     */
    const list = async () => {
      try {
        return { ...(await listPrompts(ctx.db, { workspaceId: ctx.workspaceId, ...input, filter, after, limit: limit + 1 })), note: undefined as string | undefined };
      } catch (e) {
        if (!(e instanceof OpError) || !input.topic || (e.code !== 'not_found' && e.code !== 'conflict')) throw e;
        const all = await listPrompts(ctx.db, { workspaceId: ctx.workspaceId, ...input, topic: undefined, filter, after, limit: limit + 1 });
        return { ...all, note: `${e.message} Showing prompts from every topic instead.` };
      }
    };
    const [{ prompts, total, note }, planLimit, everyPrompt] = await Promise.all([
      list(), promptLimit(ctx.db, ctx.workspaceId), listPrompts(ctx.db, { workspaceId: ctx.workspaceId, limit: 500 }),
    ]);
    const defaults = await promptDefaults(ctx.db, ctx.workspaceId, everyPrompt.prompts);
    const page = pageOf(prompts, limit, (p) => [p.created_at, p.id], bound);
    return {
      kind: 'prompts',
      ...(note ? { note } : {}),
      total,
      /* What a new prompt would run as, so a request to add some can be settled from this read
         instead of guessed: which countries the workspace already tracks in, and what the plan runs. */
      settings: {
        countries_tracked: defaults.countries,
        engines_on_plan: defaults.engines,
        default_country: defaults.settled ? defaults.country : null,
      },
      plan: planLimit ? { used: planLimit.current_count, limit: planLimit.prompt_limit } : null,
      next_cursor: page.next_cursor,
      rows: page.rows.map(({ prompt_text, target_models, ...p }) => ({ ...p, text: prompt_text, platforms: target_models })),
    };
  },
  page: '/ai-visibility/prompts',
});

export const addPromptsOp = defineOp({
  name: 'add_prompts',
  title: 'Add prompts',
  // spend: each tracked prompt is run against every engine on a schedule
  risk: 'spend',
  access: 'ai_visibility',
  description:
    'Start tracking AI-visibility prompts: the questions people ask AI engines, in their words. Each goes under a topic (name or id; a new name creates the topic). ' +
    'Send every prompt the person wants in ONE call. The plan limit is checked for the whole batch. Load the prompt-strategy skill first when you are choosing the prompts yourself. ' +
    'Each prompt runs in ONE country on a set of engines, and both change what is paid for and what the results mean. ' +
    'Call list_records (kind prompts) first: its `settings` say which countries the workspace already tracks in and which engines the plan runs. ' +
    'If the person named a country or engines, pass them. If not and settings.default_country is set, use it without asking. ' +
    'If default_country is null (no prompts yet, or several countries), ASK with ask_user before calling this, in one question set: the country (options from countries_tracked, most used first) and, when the plan has more than the three base engines, which engines.',
  input: z.object({
    prompts: z.array(z.object({
      text: z.string().min(3).describe('The question, as a person would ask it'),
      topic: z.string().describe('Topic name or id'),
    })).min(1).max(100),
    country: z.string().length(2).optional().describe('2-letter country code. Omitted: the country the workspace already tracks in (US when it has no prompts)'),
    platforms: z.array(z.enum(ALL_PLATFORMS)).min(1).optional().describe('Engines to run on. Omitted: every engine on the plan. Narrowed to the plan, never widened'),
  }),
  preview: async (input, ctx) => {
    const [existing, limit, topicList] = await Promise.all([
      listPrompts(ctx.db, { workspaceId: ctx.workspaceId, limit: 500 }),
      promptLimit(ctx.db, ctx.workspaceId),
      listTopics(ctx.db, { workspaceId: ctx.workspaceId }),
    ]);
    const defaults = await promptDefaults(ctx.db, ctx.workspaceId, existing.prompts);
    const seen = new Set(existing.prompts.map((p) => p.prompt_text.trim().toLowerCase()));
    const dupes = input.prompts.filter((p) => seen.has(p.text.trim().toLowerCase()));
    const topics = [...new Set(input.prompts.map((p) => p.topic))];
    // What these will actually run as, stated on the card, so a default is something the person
    // saw and approved rather than something that happened to them.
    const engines = input.platforms?.length ? allowedPlatforms(input.platforms, defaults.engines) : defaults.engines;
    const warnings: string[] = [
      `Runs in ${(input.country ?? defaults.country).toUpperCase()} on ${engineNames(engines)}.`,
    ];
    if (dupes.length) warnings.push(`Already tracked, skipped: ${dupes.map((d) => `"${d.text}"`).join(', ')}`);
    // A topic name that is not an exact match creates a NEW topic; say so, and name any near miss.
    for (const t of topics) {
      if (/^[0-9a-f-]{36}$/i.test(t) || topicList.some((x) => x.name.toLowerCase() === t.toLowerCase())) continue;
      const near = topicList.filter((x) => x.name.toLowerCase().includes(t.toLowerCase()) || t.toLowerCase().includes(x.name.toLowerCase()));
      warnings.push(`Creates a new topic "${t}"${near.length ? ` (you already have: ${near.map((x) => x.name).join(', ')})` : ''}.`);
    }
    if (limit && limit.remaining_prompts != null && limit.remaining_prompts < input.prompts.length) warnings.push(`Only ${limit.remaining_prompts} left on the ${limit.plan_name} plan (${limit.current_count}/${limit.prompt_limit}).`);
    return {
      summary: `Track ${plural(input.prompts.length, 'prompt')} under ${topics.length === 1 ? topics[0] : plural(topics.length, 'topic')}`,
      items: input.prompts.map((p) => ({ label: p.text, detail: topics.length > 1 ? p.topic : undefined })),
      warnings: warnings.length ? warnings : undefined,
    };
  },
  execute: async (input, ctx) => {
    // A prompt already tracked is skipped, not added twice, so repeating a request is harmless.
    const existing = await listPrompts(ctx.db, { workspaceId: ctx.workspaceId, limit: 500 });
    const seen = new Set(existing.prompts.map((p) => p.prompt_text.trim().toLowerCase()));
    const fresh = input.prompts.filter((p) => !seen.has(p.text.trim().toLowerCase()));
    const skipped = input.prompts.filter((p) => seen.has(p.text.trim().toLowerCase())).map((p) => p.text);
    if (!fresh.length) return { added: [], already_tracked: skipped, topics: [] };
    const defaults = await promptDefaults(ctx.db, ctx.workspaceId, existing.prompts);
    const country = (input.country ?? defaults.country).toUpperCase();
    const { prompts, topics } = await addPrompts(ctx.db, {
      workspaceId: ctx.workspaceId,
      createTopics: true,
      items: fresh.map((p) => ({ promptText: p.text, topic: p.topic, country, targetModels: input.platforms ?? null })),
    });
    return {
      added: prompts.map((p) => ({ id: p.id, text: p.prompt_text, topic_id: p.topic_id })),
      country,
      engines: prompts[0]?.target_models ?? defaults.engines,
      already_tracked: skipped,
      topics: topics.map((t) => ({ id: t.id, name: t.name })),
      next: 'New prompts run in the next daily cycle; results appear on the Prompts page as they come in.',
    };
  },
  page: '/ai-visibility/prompts',
});

export const updatePromptsOp = defineOp({
  name: 'update_prompts',
  title: 'Update prompts',
  // spend: edits what gets run on every future scheduled sweep
  risk: 'spend',
  access: 'ai_visibility',
  description:
    'Change tracked prompts by id (from list_records (kind prompts)): pause or resume them (enabled), move them to another topic, change country, priority or platforms. ' +
    'Text can be changed on one prompt at a time. One call for any number of prompts that get the same change.',
  input: z.object({
    ids: z.array(z.string().uuid()).min(1).max(200),
    enabled: z.boolean().optional(),
    topic: z.string().optional().describe('Move to this topic (name or id)'),
    text: z.string().optional().describe('New wording (one prompt only)'),
    country: z.string().length(2).optional(),
    priority: z.number().int().min(1).max(10).optional(),
    platforms: z.array(z.string()).optional().describe('AI platforms to run on; narrowed to what the plan includes'),
  }),
  preview: async (input, ctx) => {
    const { prompts } = await listPrompts(ctx.db, { workspaceId: ctx.workspaceId, limit: 500 });
    const hits = prompts.filter((p) => input.ids.includes(p.id));
    const change = [
      input.enabled === false ? 'pause' : input.enabled === true ? 'resume' : '',
      input.topic ? `move to ${input.topic}` : '',
      input.text ? 'reword' : '',
      input.country ? `country ${input.country}` : '',
      input.priority ? `priority ${input.priority}` : '',
      input.platforms ? `platforms: ${input.platforms.join(', ')}` : '',
    ].filter(Boolean).join(', ');
    return {
      summary: `${change ? change[0].toUpperCase() + change.slice(1) : 'Update'}: ${plural(hits.length, 'prompt')}`,
      items: hits.map((p) => ({ label: input.text && hits.length === 1 ? `${p.prompt_text} -> ${input.text}` : p.prompt_text })),
      warnings: hits.length < input.ids.length ? [`${input.ids.length - hits.length} id(s) are not prompts in this workspace.`] : undefined,
    };
  },
  execute: async (input, ctx) => {
    const { prompts, notFound } = await updatePrompts(ctx.db, {
      workspaceId: ctx.workspaceId,
      ids: input.ids,
      createTopic: true,
      patch: { enabled: input.enabled, topic: input.topic, promptText: input.text, country: input.country, priority: input.priority, targetModels: input.platforms },
    });
    return { updated: prompts.map((p) => ({ id: p.id, text: p.prompt_text, enabled: p.enabled })), not_found: notFound };
  },
  page: '/ai-visibility/prompts',
});

export const deletePromptsOp = defineOp({
  name: 'delete_prompts',
  title: 'Delete prompts',
  risk: 'destructive',
  access: 'ai_visibility',
  description:
    'Stop tracking prompts and delete them, by id (from list_records (kind prompts)). Their past results stay in analytics. ' +
    'To stop them temporarily instead, use update_prompts with enabled: false.',
  input: z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }),
  preview: async (input, ctx) => {
    const { prompts } = await listPrompts(ctx.db, { workspaceId: ctx.workspaceId, limit: 500 });
    const hits = prompts.filter((p) => input.ids.includes(p.id));
    return {
      summary: `Delete ${plural(hits.length, 'prompt')}`,
      items: hits.map((p) => ({ label: p.prompt_text, detail: p.topic ?? undefined })),
      warnings: ['Past results stay in analytics. To pause instead, turn them off.'],
    };
  },
  execute: async (input, ctx) => {
    const { deleted, notFound } = await deletePrompts(ctx.db, { workspaceId: ctx.workspaceId, ids: input.ids });
    return { deleted: deleted.length, not_found: notFound };
  },
  page: '/ai-visibility/prompts',
});

// topics

export const listTopicsOp = defineOp({
  name: 'list_topics',
  title: 'List topics',
  risk: 'read',
  access: 'ai_visibility',
  description: 'Topics prompts are grouped under, with how many prompts each has.',
  input: z.object({}),
  execute: async (_input, ctx): Promise<RecordPage> => ({ kind: 'topics', rows: await listTopics(ctx.db, { workspaceId: ctx.workspaceId }), next_cursor: null }),
  page: '/ai-visibility/prompts',
});

export const listTagsOp = defineOp({
  name: 'list_tags',
  title: 'List prompt tags',
  risk: 'read',
  access: 'ai_visibility',
  description: 'Prompt tags, for filtering prompts and AI visibility by tag_id.',
  input: z.object({}),
  execute: async (_input, ctx): Promise<RecordPage> => ({ kind: 'tags', rows: (await listTags(ctx.db, ctx.workspaceId)) as unknown as Record<string, unknown>[], next_cursor: null }),
  page: '/ai-visibility/prompts',
});

/** A tag store refusal as the operation error every surface maps the same way. */
const tagError = (e: unknown): never => {
  if (e instanceof TagError) throw new OpError(e.status === 409 ? 'conflict' : e.status === 404 ? 'not_found' : 'validation_error', e.message);
  throw e;
};

export const createTagOp = defineOp({
  name: 'create_tag',
  title: 'Create a prompt tag',
  risk: 'write',
  access: 'ai_visibility',
  description: 'Create a prompt tag, to group prompts across topics and filter AI visibility by it.',
  input: z.object({ name: z.string().min(1).max(60), color: z.string().optional() }),
  preview: async (input) => ({ summary: `Create the tag "${input.name}"` }),
  execute: async (input, ctx) => ({ tag: await createTag(ctx.db, ctx.workspaceId, input).catch(tagError) }),
  page: '/ai-visibility/prompts',
});

export const updateTagOp = defineOp({
  name: 'update_tag',
  title: 'Rename a prompt tag',
  risk: 'write',
  access: 'ai_visibility',
  description: 'Rename or recolour a prompt tag by id.',
  input: z.object({ id: z.string().uuid(), name: z.string().min(1).max(60).optional(), color: z.string().optional() }),
  execute: async ({ id, ...body }, ctx) => ({ tag: await updateTag(ctx.db, ctx.workspaceId, id, body).catch(tagError) }),
  page: '/ai-visibility/prompts',
});

export const deleteTagOp = defineOp({
  name: 'delete_tag',
  title: 'Delete a prompt tag',
  risk: 'destructive',
  access: 'ai_visibility',
  description: 'Delete a prompt tag by id. Its prompts keep running.',
  input: z.object({ id: z.string().uuid() }),
  preview: async () => ({ summary: 'Delete this tag (its prompts keep running)' }),
  execute: async ({ id }, ctx) => {
    await deleteTag(ctx.db, ctx.workspaceId, id).catch(tagError);
    return { deleted: true, id };
  },
  page: '/ai-visibility/prompts',
});

export const tagPromptsOp = defineOp({
  name: 'tag_prompts',
  title: 'Tag prompts',
  risk: 'write',
  access: 'ai_visibility',
  description: 'Add or remove tags (ids) on prompts (ids), or set their tags outright.',
  input: z.object({
    prompt_ids: z.array(z.string().uuid()).min(1).max(2000),
    add: z.array(z.string().uuid()).optional(),
    remove: z.array(z.string().uuid()).optional(),
    set: z.array(z.string().uuid()).optional().describe('Replace each prompt\'s tags with exactly these. Overrides add and remove.'),
  }),
  execute: async (input, ctx) => ({ updated: await assignTags(ctx.db, ctx.workspaceId, input).catch(tagError) }),
  page: '/ai-visibility/prompts',
});

export const createTopicOp = defineOp({
  name: 'create_topic',
  title: 'Create topic',
  risk: 'write',
  access: 'ai_visibility',
  description: 'Create a topic to group prompts under. add_prompts also creates a topic it does not find, so use this only for an empty topic.',
  input: z.object({ name: z.string().min(1), description: z.string().optional() }),
  preview: async (input) => ({ summary: `Create the topic "${input.name}"`, items: input.description ? [{ label: input.description }] : undefined }),
  execute: async (input, ctx) => ({ topic: await createTopic(ctx.db, { workspaceId: ctx.workspaceId, name: input.name, description: input.description }) }),
  page: '/ai-visibility/prompts',
});

export const updateTopicOp = defineOp({
  name: 'update_topic',
  title: 'Update topic',
  risk: 'write',
  access: 'ai_visibility',
  description: 'Rename a topic, change its description, or pause/resume it (enabled). Topic by name or id.',
  input: z.object({ topic: z.string(), name: z.string().optional(), description: z.string().optional(), enabled: z.boolean().optional() }),
  preview: async (input) => ({
    summary: [
      input.name ? `Rename "${input.topic}" to "${input.name}"` : '',
      input.enabled === false ? `Pause "${input.topic}"` : input.enabled === true ? `Resume "${input.topic}"` : '',
      input.description !== undefined ? `Update the description of "${input.topic}"` : '',
    ].filter(Boolean).join('; ') || `Update "${input.topic}"`,
  }),
  execute: async (input, ctx) => ({ topic: await updateTopic(ctx.db, { workspaceId: ctx.workspaceId, ...input }) }),
  page: '/ai-visibility/prompts',
});

export const deleteTopicsOp = defineOp({
  name: 'delete_topics',
  title: 'Delete topics',
  risk: 'destructive',
  access: 'ai_visibility',
  description: 'Delete topics (names or ids). Every prompt in them is deleted too; their past results stay in analytics.',
  input: z.object({ topics: z.array(z.string()).min(1).max(50) }),
  preview: async (input, ctx) => {
    const impact = await topicDeletionImpact(ctx.db, { workspaceId: ctx.workspaceId, topics: input.topics });
    return {
      summary: `Delete ${plural(impact.topics.length, 'topic')} and ${plural(impact.prompts, 'prompt')} in ${impact.topics.length === 1 ? 'it' : 'them'}`,
      items: impact.topics.map((t) => ({ label: t.name })),
      warnings: impact.prompts ? [`The ${plural(impact.prompts, 'prompt')} under ${impact.topics.length === 1 ? 'this topic' : 'these topics'} will be deleted too.`] : undefined,
    };
  },
  execute: async (input, ctx) => {
    const { deleted, prompts } = await deleteTopics(ctx.db, { workspaceId: ctx.workspaceId, topics: input.topics });
    return { deleted: deleted.map((t) => t.name), prompts_deleted: prompts };
  },
  page: '/ai-visibility/prompts',
});

// competitors

export const listCompetitorsOp = defineOp({
  name: 'list_competitors',
  title: 'List competitors',
  risk: 'read',
  access: 'ai_visibility',
  description: 'Tracked competitors with their domains and aliases.',
  input: z.object({ include_inactive: z.boolean().optional() }),
  execute: async (input, ctx): Promise<RecordPage> => ({
    kind: 'competitors',
    next_cursor: null,
    rows: (await listCompetitors(ctx.db, { workspaceId: ctx.workspaceId, includeInactive: input.include_inactive })).map((c) => ({
      id: c.id, name: c.name, domain: c.domain, aliases: c.aliases ?? [], alias_domains: c.alias_domains ?? [], active: c.is_active,
    })),
  }),
  page: '/ai-visibility/competitors',
});

export const discoverCompetitorsOp = defineOp({
  name: 'discover_competitors',
  title: 'Find competitors',
  risk: 'read',
  access: 'ai_visibility',
  description:
    'Brands AI answers mention that are not tracked yet, most mentioned first. For "find or suggest competitors"; then offer to add the relevant ones.',
  input: z.object({ days: z.number().int().min(7).max(90).optional(), limit: z.number().int().min(1).max(50).optional() }),
  execute: async (input, ctx): Promise<RecordPage> => ({
    kind: 'competitor_suggestions',
    next_cursor: null,
    rows: (await discoverCompetitors(ctx.db, { workspaceId: ctx.workspaceId, days: input.days, limit: input.limit })) as unknown as Record<string, unknown>[],
  }),
  page: '/ai-visibility/competitors',
});

export const addCompetitorsOp = defineOp({
  name: 'add_competitors',
  title: 'Add competitors',
  // spend: a competitor multiplies prompt tracking and Reddit scraping, billed per record
  risk: 'spend',
  access: 'ai_visibility',
  description:
    'Start tracking competitors in AI visibility (and social listening). Each needs its primary domain; add name and aliases when you know them. ' +
    'All in ONE call. A competitor already tracked is reported, not duplicated.',
  input: z.object({
    competitors: z.array(z.object({
      domain: z.string().describe('Primary domain, e.g. example.com'),
      name: z.string().optional(),
      aliases: z.array(z.string()).optional().describe('Other names it goes by'),
    })).min(1).max(50),
  }),
  preview: async (input, ctx) => {
    const tracked = await listCompetitors(ctx.db, { workspaceId: ctx.workspaceId, includeInactive: true });
    const known = new Set(tracked.filter((c) => c.is_active).map((c) => c.domain));
    const already = input.competitors.filter((c) => known.has(c.domain.replace(/^(https?:\/\/)?(www\.)?/, '').split('/')[0].toLowerCase()));
    return {
      summary: `Track ${plural(input.competitors.length, 'competitor')}`,
      items: input.competitors.map((c) => ({ label: c.name ? `${c.name} (${c.domain})` : c.domain })),
      warnings: already.length ? [`Already tracked: ${already.map((c) => c.domain).join(', ')}`] : undefined,
    };
  },
  execute: async (input, ctx) => {
    const results = [];
    for (const c of input.competitors) {
      try {
        const { competitor, created } = await trackCompetitor(ctx.db, { workspaceId: ctx.workspaceId, name: c.name, domain: c.domain, aliases: c.aliases ?? [] });
        results.push({ id: competitor.id, name: competitor.name, domain: competitor.domain, status: created ? 'added' : 'already tracked' });
      } catch (e) {
        results.push({ domain: c.domain, status: 'failed', error: (e as Error).message });
      }
    }
    return { competitors: results };
  },
  page: '/ai-visibility/competitors',
});

export const updateCompetitorOp = defineOp({
  name: 'update_competitor',
  title: 'Update competitor',
  // spend: changes who the paid sweeps are run against
  risk: 'spend',
  access: 'ai_visibility',
  description: 'Edit a tracked competitor (by name, domain or id): its name, domain, or the aliases and alias domains AI answers may use for it.',
  input: z.object({
    competitor: z.string(),
    name: z.string().optional(),
    domain: z.string().optional(),
    aliases: z.array(z.string()).optional().describe('Replaces the alias list'),
    alias_domains: z.array(z.string()).optional().describe('Replaces the alias domain list'),
  }),
  preview: async (input, ctx) => {
    const c = await resolveCompetitor(ctx.db, { workspaceId: ctx.workspaceId, ref: input.competitor });
    const items = [
      input.name !== undefined ? { label: 'Name', detail: `${c.name ?? '-'} -> ${input.name}` } : null,
      input.domain !== undefined ? { label: 'Domain', detail: `${c.domain} -> ${input.domain}` } : null,
      input.aliases !== undefined ? { label: 'Aliases', detail: input.aliases.join(', ') || '(none)' } : null,
      input.alias_domains !== undefined ? { label: 'Alias domains', detail: input.alias_domains.join(', ') || '(none)' } : null,
    ].filter((x): x is { label: string; detail: string } => !!x);
    return { summary: `Update ${c.name ?? c.domain}`, items };
  },
  execute: async (input, ctx) => ({
    competitor: await updateCompetitor(ctx.db, { workspaceId: ctx.workspaceId, ref: input.competitor, name: input.name, domain: input.domain, aliases: input.aliases, aliasDomains: input.alias_domains }),
  }),
  page: '/ai-visibility/competitors',
});

export const removeCompetitorsOp = defineOp({
  name: 'remove_competitors',
  title: 'Remove competitors',
  risk: 'destructive',
  access: 'ai_visibility',
  description: 'Stop tracking competitors (names, domains or ids). Their history stays; they leave the competitor views and comparisons.',
  input: z.object({ competitors: z.array(z.string()).min(1).max(50) }),
  preview: async (input, ctx) => {
    const list = await Promise.all(input.competitors.map((ref) => resolveCompetitor(ctx.db, { workspaceId: ctx.workspaceId, ref })));
    return {
      summary: `Stop tracking ${plural(list.length, 'competitor')}`,
      items: list.map((c) => ({ label: c.name ? `${c.name} (${c.domain})` : c.domain })),
      warnings: ['Their past data stays; they stop appearing as competitors.'],
    };
  },
  execute: async (input, ctx) => {
    const { removed } = await removeCompetitors(ctx.db, { workspaceId: ctx.workspaceId, refs: input.competitors });
    return { removed: removed.map((c) => c.name ?? c.domain) };
  },
  page: '/ai-visibility/competitors',
});

// Reddit keywords

export const listRedditKeywordsOp = defineOp({
  name: 'list_reddit_keywords',
  title: 'List Reddit keywords',
  risk: 'read',
  access: 'social',
  description: 'Terms the Activation Agent watches Reddit for, and the plan limit.',
  input: z.object({}),
  execute: async (_input, ctx): Promise<RecordPage> => {
    const [keywords, limit] = await Promise.all([listRedditKeywords(ctx.db, { workspaceId: ctx.workspaceId }), redditKeywordLimit(ctx.db, ctx.workspaceId)]);
    return { kind: 'reddit_keywords', rows: keywords.map((k) => ({ keyword: k.keyword })), next_cursor: null, plan: limit };
  },
  page: '/activation-agent/reddit',
});

export const addRedditKeywordsOp = defineOp({
  name: 'add_reddit_keywords',
  title: 'Watch Reddit for terms',
  // spend: Bright Data bills Reddit per record returned
  risk: 'spend',
  access: 'social',
  description: 'Watch Reddit for terms: threads that match appear on the Activation Agent\'s Reddit tab as they are found. Specific phrases work better than single common words.',
  input: z.object({ keywords: z.array(z.string().min(2)).min(1).max(25) }),
  preview: async (input, ctx) => {
    const limit = await redditKeywordLimit(ctx.db, ctx.workspaceId);
    return {
      summary: `Watch Reddit for ${plural(input.keywords.length, 'term')}`,
      items: input.keywords.map((k) => ({ label: k })),
      warnings: limit.max != null && limit.current + input.keywords.length > limit.max ? [`Plan allows ${limit.max}; ${limit.current} watched.`] : undefined,
    };
  },
  execute: async (input, ctx) => {
    const { added, alreadyWatched } = await addRedditKeywords(ctx.db, { workspaceId: ctx.workspaceId, userId: ctx.userId, keywords: input.keywords });
    return { added: added.map((k) => k.keyword), already_watched: alreadyWatched, next: 'Discovery has started; threads appear on the Reddit tab as they are found.' };
  },
  page: '/activation-agent/reddit',
});

export const removeRedditKeywordsOp = defineOp({
  name: 'remove_reddit_keywords',
  title: 'Stop watching Reddit terms',
  risk: 'destructive',
  access: 'social',
  description: 'Stop watching Reddit for terms (the term text, or its id).',
  input: z.object({ keywords: z.array(z.string()).min(1).max(25) }),
  preview: async (input) => ({ summary: `Stop watching Reddit for ${plural(input.keywords.length, 'term')}`, items: input.keywords.map((k) => ({ label: k })) }),
  execute: async (input, ctx) => removeRedditKeywords(ctx.db, { workspaceId: ctx.workspaceId, keywords: input.keywords }),
  page: '/activation-agent/reddit',
});

/** Tracking changes as tools. Reading what is tracked is list_records (lib/toolset). */
export const TRACKING_OPS = [
  addPromptsOp, updatePromptsOp, deletePromptsOp,
  createTopicOp, updateTopicOp, deleteTopicsOp,
  addCompetitorsOp, updateCompetitorOp, removeCompetitorsOp,
  createTagOp, updateTagOp, deleteTagOp, tagPromptsOp,
  addRedditKeywordsOp, removeRedditKeywordsOp,
];
