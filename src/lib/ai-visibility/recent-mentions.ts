/**
 * The Overview's "Recent Brand Mentions" feed. Brand-first: recent_mentions_feed returns the newest
 * executions mentioning THIS brand, because a brand-agnostic "latest 40" spans about an hour of one
 * batch and misses a brand mentioned in a few percent of prompts. Then one Postgres read for prompt
 * text and answer preview; only rows older than the preview column fall back to the blob store.
 */
import type { Db } from '@/lib/supabase/db';
import { queryPipe } from '@/lib/tinybird/query';
import { promptIdsParam } from './prompt-tags';
import { previewsFor } from './response-preview';
import type { BrandInfo } from './tinybird-analytics';

const RECENT_MENTIONS_LIMIT = 10;

/** The ai_prompt_executions columns the feed reads. */
interface ExecutionRow {
  id: string;
  prompt_id: string | null;
  prompt_text: string | null;
  model: string | null;
  executed_at: string | null;
  response_preview: string | null;
}

export interface FeedRow {
  kind: 'mention' | 'brand' | 'citation';
  execution_id: string;
  prompt_id: string;
  platform: string;
  event_time: string;
  rank: number | null;
  sentiment_score: number | null;
  name: string;
  domain: string;
  url: string;
  position: number | null;
  source_type: string;
}

export async function getRecentBrandMentions(o: {
  db: Db;
  workspaceId: string;
  brand: BrandInfo;
  topicId: string;
  startDate: string;
  endDate: string;
  model: string | null;
  promptIds?: string[];
}) {
  const rows = await queryPipe<FeedRow>('recent_mentions_feed', {
    workspace_id: o.workspaceId,
    brand_id: o.brand.brand_id,
    date_from: o.startDate,
    date_to: o.endDate,
    ...(o.topicId && o.topicId !== 'all' ? { topic_id: o.topicId.split(',') } : {}),
    ...(o.model && o.model !== 'all' ? { platform: o.model.split(',') } : {}),
    ...promptIdsParam(o.promptIds),
    limit: RECENT_MENTIONS_LIMIT,
  });
  const mentions = rows
    .filter((r) => r.kind === 'mention')
    .sort((a, b) => String(b.event_time).localeCompare(String(a.event_time)));
  if (!mentions.length) return [];
  const execIds = mentions.map((r) => r.execution_id);

  const { data: execs } = await o.db
    .from('ai_prompt_executions')
    .select('id, prompt_id, prompt_text, model, executed_at, response_preview')
    .eq('workspace_id', o.workspaceId)
    .in('id', execIds);
  const execById = new Map<string, ExecutionRow>();
  for (const e of execs ?? []) execById.set(e.id, e);

  // A row missing from Postgres (retention trim, a Tinybird row with no twin) is still labelled
  // from ai_prompts rather than shown untitled.
  const missingText = mentions.filter((r) => !execById.get(r.execution_id)?.prompt_text).map((r) => r.prompt_id);
  const [promptTextById, previews] = await Promise.all([
    missingText.length ? promptTextsById(o.db, o.workspaceId, missingText) : Promise.resolve(new Map<string, string>()),
    previewsFor(o.workspaceId, execIds, new Map(execIds.map((id) => [id, execById.get(id)?.response_preview]))),
  ]);

  return assembleRecentMentions(mentions, rows, execById, promptTextById, previews, o.brand.name);
}

async function promptTextsById(db: Db, workspaceId: string, ids: string[]) {
  const out = new Map<string, string>();
  const { data } = await db.from('ai_prompts').select('id, prompt_text').eq('workspace_id', workspaceId).in('id', [...new Set(ids)]);
  for (const p of data ?? []) out.set(p.id, p.prompt_text ?? '');
  return out;
}

/** Pure: the feed rows + Postgres rows + previews, in the widget's shape. Exported for tests. */
export function assembleRecentMentions(
  mentions: FeedRow[],
  rows: FeedRow[],
  execById: Map<string, ExecutionRow>,
  promptTextById: Map<string, string>,
  previews: Map<string, { text: string; truncated: boolean }>,
  brandName: string,
) {
  const brandsByExec = new Map<string, FeedRow[]>();
  const citsByExec = new Map<string, FeedRow[]>();
  for (const r of rows) {
    const bucket = r.kind === 'brand' ? brandsByExec : r.kind === 'citation' ? citsByExec : null;
    if (!bucket) continue;
    if (!bucket.has(r.execution_id)) bucket.set(r.execution_id, []);
    bucket.get(r.execution_id)!.push(r);
  }
  return mentions.map((mr) => {
    const ex = execById.get(mr.execution_id);
    const preview = previews.get(mr.execution_id);
    return {
      id: mr.execution_id, execution_id: mr.execution_id,
      prompt_id: ex?.prompt_id ?? mr.prompt_id,
      prompt_text: ex?.prompt_text || promptTextById.get(mr.prompt_id) || '',
      model: ex?.model ?? mr.platform,
      executed_at: ex?.executed_at ?? mr.event_time,
      // The feed shows the start of the answer; the drawer fetches the full body when one is opened.
      response_text: preview?.text ?? '',
      ...(preview?.truncated ? { response_truncated: true } : {}),
      // rank/sentiment come straight from the brand's own mention row (accurate, no re-matching).
      brand_name: brandName, brand_rank: mr.rank ?? null, sentiment_score: mr.sentiment_score ?? null,
      all_brands: (brandsByExec.get(mr.execution_id) || []).map((b) => ({ name: b.name, domain: b.domain, rank: b.rank ?? null })),
      citations: (citsByExec.get(mr.execution_id) || []).map((c) => ({
        url: c.url, domain: c.domain, position: c.position ?? null, source_type: c.source_type ?? 'unknown',
      })),
    };
  });
}
