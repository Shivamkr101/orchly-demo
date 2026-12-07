/**
 * Brand Brain operations: the same functions as the Brand Brain page (lib/brain), for agents.
 *
 * Every agent already has the live items in its prompt (lib/brain/prompt.ts). These let it read a
 * whole section or search when the prompt's budget left something out, save what a person tells
 * it, change or remove items when asked, and add files and links.
 */
import { z } from 'zod';
import { defineOp } from './define';
import { OpError } from './types';
import { addItems, listBrain, removeItems, searchBrain, updateItem } from '@/lib/brain/items';
import { addFile, listFiles, readFile, readUrl, removeFiles } from '@/lib/brain/files';
import { BRAIN_SECTIONS, SECTION_GUIDE, isPaused } from '@/lib/brain/types';
import { decodeCursor, pageOf, pgKeyOf, pgKeyset } from './paging';
import { LIMIT, type RecordPage } from './records/contract';
import { utcDay } from '@/lib/dates/utc';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (s: unknown, n = 160) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
const Section = z.enum(BRAIN_SECTIONS);
const sectionHelp = BRAIN_SECTIONS.map((s) => `${s} (${SECTION_GUIDE[s]})`).join('; ');
const page = (section?: string | null) => (section ? `/brand-brain/${section}` : '/brand-brain');

// reading

export const getBrandBrainOp = defineOp({
  name: 'get_brand_brain',
  title: 'Read Brand Brain',
  risk: 'read',
  access: 'brand_brain',
  description:
    'Read the Brand Brain: the brand profile (name, site, market, language, overview, voice, colours, other names) and every live item, ' +
    'grouped, with ids. Your prompt already holds the most important items; call this for a whole section the prompt cut short, for ids to change something, ' +
    'or for brand colours and image style when making visuals. Pass section to read one: ' + sectionHelp + '.',
  input: z.object({ section: Section.optional(), group: z.string().optional().describe('Only items in this group, by name') }),
  execute: async (input, ctx) => {
    const [{ items, groups }, { data: profile }] = await Promise.all([
      listBrain(ctx.db, { workspaceId: ctx.workspaceId, userId: ctx.userId, section: input.section }),
      ctx.db.from('brand_profiles').select('brand_name, brand_url, primary_market, primary_language, about_the_brand, writing_style, brand_colors, aliases, image_style_guide, logo_url, icon_url, brand_fonts').eq('workspace_id', ctx.workspaceId).maybeSingle(),
    ]);
    const names = new Map(groups.map((g) => [g.id, g.name]));
    const wantGroup = input.group?.trim().toLowerCase();
    const live = items.filter((i) => i.status === 'active' && !isPaused(i) && (!wantGroup || (i.group_id && names.get(i.group_id)?.toLowerCase() === wantGroup)));
    const bySection: Record<string, { group: string | null; items: { id: string; content: string; kind: string }[] }[]> = {};
    for (const it of live) {
      const s = it.scope === 'personal' ? 'personal' : it.section!;
      const g = it.group_id ? names.get(it.group_id) ?? null : null;
      const list = (bySection[s] ??= []);
      let bucket = list.find((b) => b.group === g);
      if (!bucket) { bucket = { group: g, items: [] }; list.push(bucket); }
      bucket.items.push({ id: it.id, content: it.content, kind: it.kind });
    }
    const p = (profile ?? {}) as Record<string, unknown>;
    return {
      profile: {
        brand_name: p.brand_name ?? null, website: p.brand_url ?? null, market: p.primary_market ?? null, language: p.primary_language ?? null,
        overview: clip(p.about_the_brand, 1500), voice: p.writing_style ?? null, colours: p.brand_colors ?? null, logo: p.logo_url ?? null, icon: p.icon_url ?? null, fonts: p.brand_fonts ?? null, other_names: p.aliases ?? [], image_style: p.image_style_guide ?? null,
      },
      sections: bySection,
      waiting_for_review: items.filter((i) => i.status === 'review').length,
    };
  },
  page: (o) => page(Object.keys(o?.sections ?? {})[0]),
});

export const searchBrandBrainOp = defineOp({
  name: 'search_brand_brain',
  title: 'Search Brand Brain',
  risk: 'read',
  access: 'brand_brain',
  description:
    'Brand Brain items and the text of its files, by meaning and exact words (plan names, numbers, people). Before describing the business\'s product, customers ' +
    'or proof points in detail; quote what it returns rather than paraphrasing from memory.',
  input: z.object({ query: z.string().min(3), limit: z.number().int().min(1).max(20).optional() }),
  execute: async (input, ctx) => {
    const hits = await searchBrain(ctx.db, { workspaceId: ctx.workspaceId, userId: ctx.userId, query: input.query, limit: input.limit ?? 10 });
    return {
      kind: 'brand_brain',
      rows: hits.map((h) => ({
        from: h.kind === 'item' ? `Brand Brain, ${h.section ?? 'personal'}` : `file "${h.file_name}"${h.heading ? `, ${h.heading}` : ''}`,
        text: h.content,
        ...(h.similarity != null ? { match: Math.round(h.similarity * 100) / 100 } : { match: 'exact words' }),
      })),
      note: hits.length ? undefined : 'Nothing close. Say you do not know rather than guessing, or ask the person.',
    };
  },
  page: '/brand-brain',
});

// writing

export const rememberOp = defineOp({
  name: 'remember',
  title: 'Save to Brand Brain',
  // Shown in the chat with Undo; asking first for every "noted" would make it unusable.
  risk: 'internal',
  access: 'brand_brain',
  description:
    'Save something lasting a person tells you, so every agent knows it from now on: a fact about the business, a correction, a rule for writing, a current priority, ' +
    'or (personal: true) something about how THIS person works. Save when they state it or correct you ("we never...", "actually our price is..."), or ask you to remember. ' +
    'Not for one-off requests, things already in your Brand Brain block, or anything you inferred. One statement per call, self-contained. ' +
    'When it corrects an item in your prompt, pass that item\'s id in replaces (get_brand_brain lists ids). Sections: ' + sectionHelp + '.',
  input: z.object({
    content: z.string().min(3).max(1000),
    section: Section.optional().describe('Required unless personal'),
    personal: z.boolean().optional().describe('About this person only (their role, goals, how they like answers)'),
    replaces: z.array(z.string().uuid()).max(5).optional(),
  }),
  execute: async (input, ctx) => {
    if (!input.personal && !input.section) throw new OpError('validation_error', 'Say which section it belongs to, or personal: true.');
    const result = await addItems(ctx.db, {
      workspaceId: ctx.workspaceId, userId: ctx.userId, source: 'conversation', status: 'active',
      sourceRef: ctx.threadId ? { thread_id: ctx.threadId } : undefined,
      items: [{ content: input.content, section: input.personal ? null : input.section, scope: input.personal ? 'personal' : 'workspace' }],
    });
    const saved = result.added[0] ?? result.conflicts[0]?.item;
    if (saved && input.replaces?.length) {
      await ctx.db.from('brain_items').update({ superseded_by: saved.id }).eq('workspace_id', ctx.workspaceId).in('id', input.replaces);
    }
    if (!saved) return { already_known: true, content: result.duplicates[0]?.existing ?? input.content };
    return { id: saved.id, content: saved.content, section: saved.section, personal: saved.scope === 'personal', replaced: input.replaces?.length ?? 0 };
  },
  page: (o) => (o?.personal ? '/brand-brain/personal' : page(o?.section)),
});

const NewItem = z.object({
  section: Section,
  content: z.string().min(3).max(1000),
  kind: z.enum(['fact', 'guideline']).optional().describe('fact: checkable; guideline: an instruction. Defaults by section'),
  group: z.string().optional().describe('Group name within the section, e.g. "Plans and pricing"; created if new'),
  review_at: z.string().optional().describe('Strategy only: YYYY-MM-DD to ask whether it still holds (default 90 days)'),
});

export const addToBrandBrainOp = defineOp({
  name: 'add_to_brand_brain',
  title: 'Add to Brand Brain',
  risk: 'write',
  access: 'brand_brain',
  description:
    'Add several items the person asked for in one call (their facts, guidelines or priorities). Items that repeat what is already known are skipped. ' +
    'For a single thing they just told you, remember is lighter. Sections: ' + sectionHelp + '.',
  input: z.object({ items: z.array(NewItem).min(1).max(40) }),
  preview: async (input) => ({ summary: `Add ${plural(input.items.length, 'item')} to Brand Brain`, items: input.items.map((i) => ({ label: clip(i.content, 120), detail: i.group ? `${i.section}, ${i.group}` : i.section })) }),
  execute: async (input, ctx) => {
    const today = Date.now();
    const result = await addItems(ctx.db, {
      workspaceId: ctx.workspaceId, userId: ctx.userId, source: 'you', status: 'active',
      items: input.items.map((i) => ({
        ...i,
        review_at: i.section === 'strategy' ? (i.review_at ?? utcDay(today + 90 * 86_400_000)) : null,
        steers: i.section === 'strategy' ? ['recommendations', 'content'] : null,
      })),
    });
    return { added: result.added.map((a) => a.content), already_known: result.duplicates.map((d) => d.content) };
  },
  page: '/brand-brain',
});

export const updateBrandBrainOp = defineOp({
  name: 'update_brand_brain',
  title: 'Change a Brand Brain item',
  risk: 'write',
  access: 'brand_brain',
  description: 'Change one item by id (from get_brand_brain): its wording, section, group, whether agents use it (status active or off), or whether it is used to fact-check AI answers.',
  input: z.object({
    id: z.string().uuid(),
    content: z.string().min(3).max(1000).optional(),
    section: Section.optional(),
    group: z.string().nullable().optional().describe('Group name, or null to ungroup'),
    status: z.enum(['active', 'off']).optional(),
    fact_check: z.boolean().optional(),
  }),
  preview: async (input, ctx) => {
    const { data } = await ctx.db.from('brain_items').select('content').eq('workspace_id', ctx.workspaceId).eq('id', input.id).maybeSingle();
    return { summary: 'Change a Brand Brain item', items: [{ label: clip((data as { content?: string } | null)?.content ?? input.id, 120), detail: input.content ? `-> ${clip(input.content, 120)}` : Object.keys(input).filter((k) => k !== 'id').join(', ') }] };
  },
  execute: async (input, ctx) => {
    const { id, ...patch } = input;
    const item = await updateItem(ctx.db, { workspaceId: ctx.workspaceId, userId: ctx.userId, id, patch });
    return { id: item.id, content: item.content, section: item.section, status: item.status };
  },
  page: (o) => page(o?.section),
});

export const removeFromBrandBrainOp = defineOp({
  name: 'remove_from_brand_brain',
  title: 'Remove from Brand Brain',
  risk: 'destructive',
  access: 'brand_brain',
  description: 'Delete items by id (from get_brand_brain). To stop agents using something but keep it, use update_brand_brain with status off instead.',
  input: z.object({ ids: z.array(z.string().uuid()).min(1).max(50) }),
  preview: async (input, ctx) => {
    const { data } = await ctx.db.from('brain_items').select('content').eq('workspace_id', ctx.workspaceId).in('id', input.ids);
    const rows = (data ?? []) as { content: string }[];
    return { summary: `Remove ${plural(rows.length, 'item')} from Brand Brain`, items: rows.map((r) => ({ label: clip(r.content, 140) })) };
  },
  execute: async (input, ctx) => removeItems(ctx.db, { workspaceId: ctx.workspaceId, userId: ctx.userId, ids: input.ids }),
  page: '/brand-brain',
});

// files and links

export const listBrainFilesOp = defineOp({
  name: 'list_brain_files',
  title: 'List Brand Brain files',
  risk: 'read',
  access: 'brand_brain',
  description: 'Brand Brain files and links, newest first; search their text with search (kind brand_brain).',
  input: z.object({ ...LIMIT }),
  execute: async (input, ctx): Promise<RecordPage> => {
    const limit = input.limit ?? 50;
    const bound = { k: 'brain_files' };
    const q = pgKeyset(ctx.db.from('brain_files').select('id, name, url, status, chunk_count, facts_drafted, created_at').eq('workspace_id', ctx.workspaceId),
      'created_at', 'desc', decodeCursor(input.cursor, bound, 2));
    const { data, error } = await q.limit(limit + 1);
    if (error) throw new OpError('unavailable', 'Brand Brain files could not be read right now.', undefined, 'Retry shortly.');
    const page = pageOf((data ?? []) as Array<Record<string, unknown>>, limit, pgKeyOf('created_at'), bound);
    return { kind: 'brain_files', ...page, rows: page.rows.map((f) => ({ id: f.id, name: f.name, url: f.url, status: f.status, passages: f.chunk_count, facts_drafted: f.facts_drafted })) };
  },
  page: '/brand-brain/files',
});

export const readBrainFileOp = defineOp({
  name: 'read_brain_file',
  title: 'Read a Brand Brain file',
  risk: 'read',
  access: 'brand_brain',
  longText: true,
  description:
    'A Brand Brain file in order, by id or name, when a person names one or passages are not enough; pass next_offset to continue.',
  input: z.object({
    id: z.string().uuid().optional(),
    name: z.string().optional().describe('File name, or part of it'),
    offset: z.number().int().min(0).optional(),
  }).refine((v) => v.id || v.name, 'Pass id or name.'),
  execute: async (input, ctx) => readFile(ctx.db, { workspaceId: ctx.workspaceId, id: input.id, name: input.name, offset: input.offset ?? 0 }),
  page: '/brand-brain/files',
});

export const addBrainFileOp = defineOp({
  name: 'add_brain_file',
  title: 'Add a file to Brand Brain',
  risk: 'write',
  access: 'brand_brain',
  // A URL is one scrape, billed like scrape_page's.
  meter: { feature: 'web-scrape', vendor: 'web-data', unitKind: 'scrape', units: (input) => (input?.url ? 1 : 0) },
  description:
    'Add a file or link to the Brand Brain so every agent can search and cite it ("add this page to Brand Brain", "save this doc"): a web page (url), a file attached to this chat (attachment, by file name), ' +
    'or text the person gave you (text + name). Searchable immediately; its key facts are drafted for the person to review. ' +
    'Use for case studies, product docs, pricing sheets, positioning, FAQs.',
  input: z.object({
    url: z.string().url().optional(),
    attachment: z.string().optional().describe('File name of an attachment on the latest message'),
    text: z.string().optional(),
    name: z.string().optional().describe('Name for it (required with text; defaults to the page title or file name)'),
  }),
  preview: async (input, ctx) => {
    const what = input.url ? input.url : input.attachment ? `the attached file "${input.attachment}"` : `"${input.name ?? 'Untitled'}"`;
    const att = input.attachment ? ctx.attachments?.find((a) => a.name === input.attachment) : null;
    return {
      summary: `Add ${what} to Brand Brain`,
      items: input.text ? [{ label: clip(input.text, 240) }] : undefined,
      warnings: input.attachment && ctx.attachments && !att?.text ? ['That attachment has no readable text.'] : undefined,
    };
  },
  execute: async (input, ctx) => {
    let name = input.name;
    let content = input.text;
    let type = 'text';
    if (input.url) {
      const page = await readUrl(input.url, { via: 'caller' });
      content = page.text;
      name = name ?? page.name;
      type = 'url';
    } else if (input.attachment) {
      const att = ctx.attachments?.find((a) => a.name === input.attachment);
      if (!att) throw new OpError('not_found', `No attachment named "${input.attachment}" on the latest message. Files are available only on the message they were attached to.`);
      if (!att.text) throw new OpError('validation_error', `"${att.name}" has no readable text to store.`);
      content = att.text;
      name = name ?? att.name;
      type = att.name.split('.').pop()?.toLowerCase() || 'file';
    } else if (!content) {
      throw new OpError('validation_error', 'Give a url, an attachment, or text.');
    }
    const { file, chunks } = await addFile(ctx.db, { workspaceId: ctx.workspaceId, userId: ctx.userId, name: name ?? 'Untitled', text: content ?? '', url: input.url ?? null, type });
    return { file: { id: file.id, name: file.name }, passages: chunks, next: 'Searchable now with search (kind brand_brain). Its key facts are being drafted for the person to review on the Brand Brain page.' };
  },
  page: '/brand-brain/files',
});

export const removeBrainFilesOp = defineOp({
  name: 'remove_brain_files',
  title: 'Remove Brand Brain files',
  risk: 'destructive',
  access: 'brand_brain',
  description: 'Remove files or links by id (list_records, kind brain_files). Agents stop citing them; facts already kept from them stay.',
  input: z.object({ ids: z.array(z.string().uuid()).min(1).max(50) }),
  preview: async (input, ctx) => {
    const files = (await listFiles(ctx.db, { workspaceId: ctx.workspaceId })).filter((f) => input.ids.includes(f.id));
    return { summary: `Remove ${plural(files.length, 'file')} from Brand Brain`, items: files.map((f) => ({ label: f.name, detail: f.url ?? undefined })) };
  },
  execute: async (input, ctx) => removeFiles(ctx.db, { workspaceId: ctx.workspaceId, ids: input.ids }),
  page: '/brand-brain/files',
});

// remember is registered on its own (tools/index.ts): every agent has it.
/** Brand Brain as tools. Searching it and reading its files are the shared search, list_records and inspect (lib/toolset). */
export const BRAIN_OPS = [getBrandBrainOp, addToBrandBrainOp, updateBrandBrainOp, removeFromBrandBrainOp, addBrainFileOp, removeBrainFilesOp];
