/**
 * How each enabled tracked prompt did for the brand over the report range: completed runs, and the
 * share of them whose answer named the brand.
 */
import type { Db } from '@/lib/supabase/db';
import { queryPipe } from '@/lib/tinybird/query';
import type { ReportData } from '../report-data';
import type { ReportContext } from './context';

export type PromptResult = ReportData['queryPerformance']['bestQueries'][number];

/** At or above this share of answers naming the brand, a prompt counts as strong visibility. */
const STRONG = 10;
const PER_SLIDE = 4;

interface MentionRow { execution_id: string | null }

export async function promptResults(db: Db, ctx: ReportContext): Promise<PromptResult[]> {
  const { data: topics } = await db
    .from('ai_topics')
    .select('id, name, ai_prompts (id, prompt_text, enabled)')
    .eq('workspace_id', ctx.workspaceId);
  const prompts = (topics ?? []).flatMap((topic) => (topic.ai_prompts ?? []).filter((p) => p.enabled).map((prompt) => ({ prompt, topic })));

  // One read for the whole workspace, intersected with each prompt's runs below.
  const mentioned = new Set<string>();
  if (ctx.ownBrandId) {
    const rows = await queryPipe<MentionRow>('brand_execution_mentions', {
      workspace_id: ctx.workspaceId, brand_id: ctx.ownBrandId, date_from: ctx.startDate, date_to: ctx.endDate,
    });
    for (const r of rows) if (r.execution_id) mentioned.add(String(r.execution_id));
  }

  return Promise.all(prompts.map(async ({ prompt, topic }) => {
    // The exact count, and the ids (capped by the API's row limit) to intersect with mentions.
    const { data: executions, count } = await db
      .from('ai_prompt_executions')
      .select('id', { count: 'exact' })
      .eq('prompt_id', prompt.id)
      .eq('workspace_id', ctx.workspaceId)
      .eq('status', 'completed')
      .gte('executed_at', ctx.startISO)
      .lte('executed_at', ctx.endISO);
    // A prompt that never ran still counts, at 0, as an opportunity.
    if (!executions || executions.length === 0) {
      return { query: prompt.prompt_text, topic: topic.name, totalExecutions: 0, avgVisibility: 0, isMentioned: false };
    }
    const mentions = executions.reduce((n, e) => n + (mentioned.has(String(e.id)) ? 1 : 0), 0);
    // A null count means the count failed; report 0 rather than pass null on as a count.
    const totalExecutions = count ?? 0;
    const avgVisibility = totalExecutions > 0 ? Math.round((mentions / totalExecutions) * 100) : 0;
    return { query: prompt.prompt_text, topic: topic.name, totalExecutions, avgVisibility, isMentioned: avgVisibility > 0 };
  }));
}

export function queryPerformance(prompts: PromptResult[]): ReportData['queryPerformance'] {
  const bestQueries = prompts
    .filter((p) => p.avgVisibility >= STRONG)
    .sort((a, b) => b.avgVisibility - a.avgVisibility)
    .slice(0, PER_SLIDE);
  // Lowest visibility first; among equals, the prompts that ran most.
  const opportunities = prompts
    .filter((p) => p.avgVisibility < STRONG)
    .sort((a, b) => (a.avgVisibility !== b.avgVisibility ? a.avgVisibility - b.avgVisibility : b.totalExecutions - a.totalExecutions))
    .slice(0, PER_SLIDE);
  return { bestQueries, opportunities, totalTracked: prompts.length, mentionedCount: prompts.filter((p) => p.isMentioned).length };
}

export function queryCoverage(prompts: PromptResult[]): number {
  return prompts.length > 0 ? Math.round((prompts.filter((p) => p.isMentioned).length / prompts.length) * 100) : 0;
}
