/**
 * One AI answer in full: the prompt, the answer text, the brands it named (with rank and sentiment)
 * and the sources it cited. Shared by the Responses drawer (/api/ai-visibility/responses/[id]) and
 * the public API (GET /v1/responses/{id}).
 *
 * The caller authorizes the workspace; this only reads rows that belong to it.
 */
import type { Db } from '@/lib/supabase/db';
import { getBlobStore } from '@/lib/blob-store';
import { queryPipe } from '@/lib/tinybird/query';
import { sameHost } from '@/lib/url';
import { utcDay } from '@/lib/dates/utc';

const EXECUTION_COLUMNS = 'id, prompt_id, topic_id, workspace_id, model, prompt_text, executed_at, status, total_brands_detected, execution_duration_ms, cost_usd, ai_prompts ( prompt_text )';

export interface ExecutionRow {
  id: string;
  prompt_id: string;
  topic_id: string;
  workspace_id: string;
  model: string;
  prompt_text: string;
  executed_at: string | null;
  status: string | null;
  total_brands_detected: number | null;
  execution_duration_ms: number | null;
  cost_usd: number | null;
  ai_prompts: { prompt_text: string } | null;
}

/** One row of execution_details.pipe: a brand the answer named, or a source it cited. */
interface DetailRow {
  kind: string;
  name?: string;
  domain?: string;
  is_primary?: number | string | boolean;
  rank?: number | string | null;
  mention_count?: number | string | null;
  sentiment_score?: number | string | null;
  sentiment_label?: string | null;
  context?: string | null;
  url?: string;
  title?: string | null;
  position?: number | string | null;
  content_type?: string | null;
  source_type?: string | null;
}

/**
 * The execution row by id alone, for callers that authorize after reading it (the drawer route reads
 * it once, checks membership on its workspace_id, then hands it to readResponseDetail). The caller
 * must not return anything from it before that check.
 */
export async function loadExecutionRow(db: Db, executionId: string): Promise<ExecutionRow | null> {
  const { data } = await db.from('ai_prompt_executions').select(EXECUTION_COLUMNS).eq('id', executionId).maybeSingle();
  return data ?? null;
}

const DAY_MS = 86_400_000;

export async function readResponseDetail(db: Db, workspaceId: string, executionId: string, row?: ExecutionRow | null) {
  let execution = row && row.id === executionId && row.workspace_id === workspaceId ? row : null;
  if (!execution) {
    const { data } = await db.from('ai_prompt_executions').select(EXECUTION_COLUMNS)
      .eq('id', executionId).eq('workspace_id', workspaceId).maybeSingle();
    execution = data ?? null;
  }
  if (!execution) return null;

  // The Tinybird rows are stamped when analysis started, a moment before the Postgres row, so a
  // day either side bounds them safely and lets the read prune to one or two partitions.
  const at = Date.parse(execution.executed_at ?? '');
  const bounds = Number.isFinite(at) ? { exec_from: utcDay(at - DAY_MS), exec_to: utcDay(at + DAY_MS) } : {};

  // Everything below needs only the two ids, so it runs in parallel; each source degrades to empty
  // rather than failing the whole answer.
  const [brandProfile, detailRows, blob] = await Promise.all([
    db.from('brand_profiles').select('brand_url').eq('workspace_id', workspaceId).maybeSingle().then((r) => r.data),
    queryPipe<DetailRow>('execution_details', { workspace_id: workspaceId, execution_ids: [executionId], ...bounds }).catch((): DetailRow[] => []),
    getBlobStore().getResponse(workspaceId, executionId).catch(() => null),
  ]);
  const brandRows = detailRows.filter((r) => r.kind === 'brand')
    .sort((a, b) => Number(a.rank || 0) - Number(b.rank || 0));
  const citationRows = detailRows.filter((r) => r.kind === 'citation')
    .sort((a, b) => Number(a.position || 0) - Number(b.position || 0));

  const detectedBrands = brandRows.map((b) => ({
    brand_name: b.name, brand_domain: b.domain, rank: Number(b.rank || 0),
    mention_count: Number(b.mention_count || 0),
    sentiment_score: b.sentiment_score == null ? null : Number(b.sentiment_score),
    sentiment_label: b.sentiment_label, is_primary_brand: !!Number(b.is_primary), context_sentence: b.context,
  }));

  const ownDomain = brandProfile?.brand_url;
  const primaryBrand = detectedBrands.find((b) =>
    ownDomain && b.brand_domain ? sameHost(ownDomain, b.brand_domain) : b.is_primary_brand);

  const citations = citationRows.map((c) => ({
    url: c.url, domain: c.domain, title: c.title, position: Number(c.position || 0),
    content_type: c.content_type, semantic_source_type: c.source_type,
  }));

  const sentiment_score = primaryBrand?.sentiment_score ?? null;
  const sentiment_label = primaryBrand?.sentiment_label ?? (
    sentiment_score !== null ? (sentiment_score >= 70 ? 'positive' : sentiment_score >= 40 ? 'neutral' : 'negative') : null
  );

  const e = execution;
  return {
    id: e.id,
    prompt_id: e.prompt_id,
    topic_id: e.topic_id,
    model: e.model,
    prompt_text: e.prompt_text || e.ai_prompts?.prompt_text,
    response_text: blob?.response_text ?? null,
    markdown_response: blob?.markdown_response ?? null,
    executed_at: e.executed_at,
    visibility_score: primaryBrand ? 100 : 0,
    rank_position: primaryBrand?.rank ?? null,
    sentiment_score,
    sentiment_label,
    mention_count: primaryBrand ? 1 : 0,
    mentions: [] as unknown[],
    citations,
    citations_count: citations.length,
    detected_brands: detectedBrands,
    total_brands_detected: e.total_brands_detected || 0,
    execution_duration_ms: e.execution_duration_ms,
    cost_usd: e.cost_usd,
  };
}
