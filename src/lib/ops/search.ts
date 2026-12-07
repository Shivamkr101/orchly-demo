/**
 * Search by meaning: the site's own pages and the Brand Brain, one kind per call of the shared
 * `search` tool. Finding a record by its words is a list filter instead (list_records `search`,
 * `contains`); measured over 60 days, that is how agents look things up in lists, and nothing asked
 * for one search across every kind, so there is no cross-kind index to keep in step.
 */
import { z } from 'zod';
import { embedText, toPgVector } from '@/lib/ai-visibility/embeddings';
import { defineOp } from './define';
import { OpError } from './types';

export const searchSiteOp = defineOp({
  name: 'search_site',
  title: 'Search the site',
  risk: 'read',
  access: 'site_content',
  thirdPartyContent: true,
  cost: 2,
  description:
    'The site\'s own pages about a topic, by meaning, best first (url, title, snippet, relevance): where a topic already lives, internal-link spots, ' +
    'where a link to a prospect would fit naturally.',
  input: z.object({
    query: z.string().min(2).max(500).describe('A topic, phrase, or the gist of a page'),
    limit: z.number().int().min(1).max(20).optional().describe('Default 8'),
  }),
  page: '/pages',
  execute: async (input, ctx) => {
    const limit = input.limit ?? 8;
    const emb = await embedText(input.query, { supabase: ctx.db, workspace_id: ctx.workspaceId, run_id: null });
    if (emb) {
      const { data, error } = await ctx.db.rpc('match_page_content', { p_workspace_id: ctx.workspaceId, p_embedding: toPgVector(emb), p_match_count: limit });
      if (!error && Array.isArray(data) && data.length) {
        return {
          kind: 'site',
          rows: (data as Array<Record<string, unknown>>).map((r) => ({
            url: r.url, title: r.title, description: r.description, words: r.word_count,
            relevance: Math.round(Math.max(0, Math.min(1, Number(r.similarity ?? 0))) * 100),
          })),
        };
      }
    }
    // Words, when embeddings are down or no page has a vector yet.
    const { data, error } = await ctx.db.from('page_content').select('url, title, description, word_count')
      .eq('workspace_id', ctx.workspaceId).textSearch('fts', input.query, { type: 'websearch' }).limit(limit);
    if (error) throw new OpError('unavailable', 'The site\'s pages could not be searched right now.', undefined, 'Retry shortly.');
    const rows = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({ url: r.url, title: r.title, description: r.description, words: r.word_count }));
    return {
      kind: 'site',
      rows,
      ...(rows.length ? (emb ? {} : { note: 'Matched on words: search by meaning is unavailable right now.' }) : { note: 'No page matches, or the site is not indexed yet (it syncs from the sitemap daily).' }),
    };
  },
});
