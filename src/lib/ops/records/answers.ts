/**
 * AI answers as records: what the answer engines said for the tracked prompts, and one answer in
 * full. For what the answers add up to (visibility, share of voice, citations) use the metrics source.
 */
import { z } from 'zod';
import { cachedQueryPipe } from '@/lib/tinybird/query';
import { readResponseDetail } from '@/lib/ai-visibility/response-detail';
import { commonFilters, periodFrom, periodView, resolvePromptIds } from '@/lib/api/params';
import { defineOp } from '../define';
import { OpError } from '../types';
import { offsetOf, offsetPage } from '../paging';
import { LIMIT, type RecordPage } from './contract';
import { log } from '@/lib/log';

const FILTERS = {
  date_from: z.string().optional().describe('Start date YYYY-MM-DD (defaults to 30 days ago)'),
  date_to: z.string().optional().describe('End date YYYY-MM-DD (defaults to today)'),
  // Each takes one value or several, comma-separated.
  platform: z.string().optional().describe('chatgpt, perplexity, gemini...'),
  topic_id: z.string().optional(),
  country: z.string().optional(),
  tag_id: z.string().optional(),
  branding: z.string().optional().describe('branded, non_branded'),
  intent: z.string().optional().describe('informational, commercial, transactional'),
  prompt_id: z.string().optional(),
  status: z.string().optional().describe('completed, failed'),
};

export const listAnswersOp = defineOp({
  name: 'list_answers',
  title: 'List AI answers',
  risk: 'read',
  access: 'ai_visibility',
  description: 'AI answers to tracked prompts, newest first: platform, prompt, status, brands detected.',
  input: z.object({ ...FILTERS, ...LIMIT }),
  page: '/ai-visibility/prompts',
  execute: async ({ limit: rawLimit, cursor, ...filters }, ctx): Promise<RecordPage> => {
    const limit = rawLimit ?? 50;
    const bound = { k: 'answers', ...filters };
    const offset = offsetOf(cursor, bound);
    const sp = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
    const period = periodFrom(sp);
    const promptIds = filters.prompt_id ? undefined : await resolvePromptIds(ctx.db, ctx.workspaceId, sp);
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await cachedQueryPipe('prompt_executions', {
        workspace_id: ctx.workspaceId, date_from: period.from, date_to: period.to,
        ...(filters.prompt_id ? { prompt_id: filters.prompt_id } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...commonFilters(sp, promptIds),
        limit: limit + 1, offset,
      });
    } catch (e) {
      void log.error('answers failed', (e as Error)?.message);
      throw new OpError('unavailable', 'AI answers could not be read right now.', undefined, 'Retry shortly.');
    }
    return { kind: 'answers', period: periodView(period), ...offsetPage(rows, offset, limit, bound) };
  },
});

export const inspectAnswerOp = defineOp({
  name: 'inspect_answer',
  title: 'Read an AI answer',
  risk: 'read',
  access: 'ai_visibility',
  // An answer engine's text, often quoting the web.
  thirdPartyContent: true,
  description: 'One AI answer: its text, brands named (rank, sentiment) and sources cited.',
  input: z.object({ id: z.string().uuid() }),
  page: '/ai-visibility/prompts',
  execute: async (input, ctx) => {
    const detail = await readResponseDetail(ctx.db, ctx.workspaceId, input.id);
    if (!detail) throw new OpError('not_found', 'No answer with that id in this workspace.', undefined, 'Take the id (execution_id) from list_records (kind answers).');
    return detail as unknown as Record<string, unknown>;
  },
});
