// Brand Brain: what every agent knows about the business (facts, guidelines, files) and the brand
// profile. Every read and change is the operation the Brand Brain page and the agents use.
import { z } from 'zod';
import { addItems } from '@/lib/brain/items';
import { BRAIN_SECTIONS } from '@/lib/brain/types';
import {
  getBrandBrainOp, searchBrandBrainOp, updateBrandBrainOp, removeFromBrandBrainOp,
  listBrainFilesOp, readBrainFileOp, addBrainFileOp, removeBrainFilesOp,
} from '@/lib/ops/brain';
import { updateBrandProfileOp } from '@/lib/ops/brand';
import { endpoint, int, uuid, type Endpoint } from '../define';
import { opEndpoint } from '../adapters';
import { asApiError } from '../errors';

const TAG = 'Brand Brain';

export const brandBrainEndpoints: Endpoint[] = [
  opEndpoint(getBrandBrainOp, { id: 'getBrandBrain', method: 'GET', path: '/brand-brain', tag: TAG, summary: 'The brand profile and every live fact and guideline, by section', scope: 'content:read' }),
  opEndpoint(searchBrandBrainOp, { id: 'searchBrandBrain', method: 'GET', path: '/brand-brain/search', tag: TAG, summary: 'Search items and file text by meaning and exact words', scope: 'content:read' , shape: ({ kind: _k, rows, ...r }) => ({ ...r, results: rows }) }),

  /*
   * Items from a program go to review by default, unlike items a person adds in the app: nobody is
   * looking when a script writes, and every agent writes from whatever is live. `review: false` for a
   * caller that is itself the source of truth. Same library (lib/brain/items) as the app and agents.
   */
  endpoint({
    id: 'createBrandBrainItems', method: 'POST', path: '/brand-brain/items', tag: TAG,
    summary: 'Add facts or guidelines (1 to 50); they wait for review unless review is false',
    kind: 'write', scope: 'content:write', status: 201,
    input: z.object({
      items: z.array(z.object({
        section: z.enum(BRAIN_SECTIONS),
        content: z.string().min(3).max(1000),
        kind: z.enum(['fact', 'guideline']).default('fact'),
        group: z.string().max(80).optional(),
      })).min(1).max(50),
      review: z.boolean().default(true),
    }),
    handler: async (input, ctx) => {
      const r = await addItems(ctx.db, {
        workspaceId: ctx.workspaceId, userId: ctx.userId, source: 'you', status: input.review ? 'review' : 'active',
        items: input.items.map((i) => ({ section: i.section, content: i.content, kind: i.kind, group: i.group ?? null })),
      }).catch(asApiError);
      return {
        added: r.added.map((i) => ({ id: i.id, section: i.section, content: i.content, status: i.status })),
        duplicates: r.duplicates,
        conflicts: r.conflicts.map((c) => ({ id: c.item.id, content: c.item.content, would_replace: c.existing })),
      };
    },
  }),
  opEndpoint(updateBrandBrainOp, {
    id: 'updateBrandBrainItem', method: 'PATCH', path: '/brand-brain/items/{id}', tag: TAG,
    summary: 'Change an item: wording, section, group, on/off, fact-check use', scope: 'content:write',
  }),
  opEndpoint(removeFromBrandBrainOp, {
    id: 'deleteBrandBrainItem', method: 'DELETE', path: '/brand-brain/items/{id}', tag: TAG, summary: 'Remove an item', scope: 'content:write',
    input: z.object({ id: uuid() }),
    map: ({ id }) => ({ ids: [id] }),
  }),

  opEndpoint(listBrainFilesOp, {
    id: 'listBrandBrainFiles', method: 'GET', path: '/brand-brain/files', tag: TAG, summary: 'Files and links in Brand Brain', scope: 'content:read',
    map: (i) => ({ limit: 500, ...i }), shape: ({ kind: _k, rows, ...r }) => ({ ...r, files: rows }),
  }),
  opEndpoint(readBrainFileOp, {
    id: 'readBrandBrainFile', method: 'GET', path: '/brand-brain/files/{id}', tag: TAG,
    summary: 'One file\'s text in order, a page at a time (pass next_offset)', scope: 'content:read',
    input: z.object({ id: uuid(), offset: int(0, 10_000_000).optional() }),
  }),
  opEndpoint(addBrainFileOp, {
    id: 'createBrandBrainFile', method: 'POST', path: '/brand-brain/files', tag: TAG,
    summary: 'Add a web page (url) or a document (name + text); searchable at once, key facts drafted for review',
    scope: 'content:write', status: 201, credits: { feature: 'web-scrape', estimate: 3 },
    input: z.object({ url: z.string().url().optional(), name: z.string().max(200).optional(), text: z.string().max(1_500_000).optional() }),
  }),
  opEndpoint(removeBrainFilesOp, {
    id: 'deleteBrandBrainFile', method: 'DELETE', path: '/brand-brain/files/{id}', tag: TAG, summary: 'Remove a file', scope: 'content:write',
    input: z.object({ id: uuid() }),
    map: ({ id }) => ({ ids: [id] }),
  }),

  opEndpoint(updateBrandProfileOp, {
    id: 'updateBrandProfile', method: 'PATCH', path: '/brand-profile', tag: TAG,
    summary: 'Change the brand profile agents write from: name, site, market, language, about, voice, aliases', scope: 'content:write',
  }),
];
