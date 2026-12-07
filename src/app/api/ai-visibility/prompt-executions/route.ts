/**
 * One page of prompt executions, then one wave for that page: brands and citations (bounded to the
 * page's run days), the total, prompt texts and answers. light=1 returns the stored preview instead
 * of downloading every response body; the drawer fetches one body when a row is opened. Search needs
 * full text, so it reads the bodies. Cached whole under the 'visibility' data version.
 */

import { NextResponse } from 'next/server';
import { route } from '@/lib/route';
import type { Db } from '@/lib/supabase/db';
import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { getBlobStore } from '@/lib/blob-store';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { previewsFor } from '@/lib/ai-visibility/response-preview';
import {
  ownBrandOf, promptTexts, dayBounds, filterValue, VISIBILITY_VIEW_TTL_SECONDS,
} from '@/lib/ai-visibility/route-kit';

const num = (v: unknown) => (v == null ? 0 : Number(v));

/** prompt_executions: one row per completed execution. */
interface ExecutionRow {
  execution_id: string; prompt_id: string; topic_id: string; platform: string; status: string; event_time: string;
  total_brands_detected: number | string | null; execution_duration_ms: number | string | null; cost_usd: number | string | null;
}

/** execution_details: a detected brand (kind 'brand') or a citation (any other kind) of one execution. */
interface ExecutionDetailRow {
  execution_id: string; kind: string; name: string | null; domain: string | null; rank: number | string | null;
  mention_count: number | string | null; sentiment_score: number | string | null; sentiment_label: string | null;
  is_primary: number | string | null; brand_type: string | null; context: string | null;
  url: string | null; title: string | null; position: number | string | null; content_type: string | null; source_type: string | null;
}

interface DetectedBrand {
  brand_name: string | null; brand_domain: string | null; rank: number; mention_count: number;
  sentiment_score: number | null; sentiment_label: string | null; is_primary_brand: boolean; brand_type: string | null;
  context_sentence: string | null;
}

interface ExecutionCitation {
  url: string | null; domain: string | null; title: string | null; position: number;
  content_type: string | null; semantic_source_type: string | null;
}

interface ExecutionBody { response_text: string; markdown_response?: string; truncated?: boolean }

export const GET = route({ cache: true }, async ({ req: request, ws: ctx, db, workspaceId, time }) => {
  const sp = request.nextUrl.searchParams;
  const topicId = sp.get('topic_id');
  const promptId = filterValue(sp.get('prompt_id'));
  const startDate = (sp.get('start_date') || '2000-01-01').split('T')[0];
  const endDate = (sp.get('end_date') || '2100-01-01').split('T')[0];
  const model = sp.get('model');
  const search = sp.get('search');
  const light = (sp.get('light') === '1' || sp.get('light') === 'true') && !search;
  const brandName = sp.get('brand_name');
  const brandDomain = sp.get('brand_domain');
  if (!topicId) return NextResponse.json({ error: 'topic_id is required' }, { status: 400 });

  const promptIds = promptId ? undefined : await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  // Search filters the whole set in memory, so it reads one bounded batch instead of a page.
  const pageSize = Math.min(100, Math.max(1, parseInt(sp.get('page_size') || '25', 10)));
  const page = Math.max(1, parseInt(sp.get('page') || '1', 10));

  const cp: PipeParams = { workspace_id: workspaceId, date_from: startDate, date_to: endDate, topic_id: topicId, status: 'completed' };
  if (filterValue(model)) cp.platform = model;
  if (promptId) cp.prompt_id = promptId;
  else Object.assign(cp, promptIdsParam(promptIds));
  cp.limit = search ? 200 : pageSize;
  if (!search) cp.offset = (page - 1) * pageSize;

  const own = ownBrandOf(ctx);
  const targetBrandName = brandName || own?.canonical_name || null;
  const targetBrandDomain = brandDomain || own?.primary_domain || null;
  const normTarget = normalizeDomain(targetBrandDomain);

  const body = await time('view', withViewCache({
    workspaceId,
    domain: 'visibility',
    view: 'ai-prompt-executions:v2',
    params: { ...cp, workspace_id: undefined, light, search: search ?? null, brandName, brandDomain, own: own?.id ?? null },
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS,
    isEmpty: (v) => !v.executions.length,
    compute: async () => {
      const execRows = await queryPipe<ExecutionRow>('prompt_executions', cp);
      const ids = execRows.map((e) => e.execution_id);
      const [detail, countRows, promptText, bodies] = await Promise.all([
        ids.length
          ? queryPipe<ExecutionDetailRow>('execution_details', { workspace_id: workspaceId, execution_ids: ids, ...dayBounds(execRows.map((e) => e.event_time)) })
          : Promise.resolve([] as ExecutionDetailRow[]),
        promptId
          ? queryPipe<{ total: number | string }>('prompt_executions_count', { workspace_id: workspaceId, prompt_id: promptId, date_from: startDate, date_to: endDate, ...(cp.platform ? { platform: cp.platform } : {}) })
          : Promise.resolve([] as { total: number | string }[]),
        promptTexts(db, workspaceId, execRows.map((e) => e.prompt_id)),
        loadBodies(db, workspaceId, ids, light),
      ]);
      const totalCount = num(countRows[0]?.total) || execRows.length;

      const brandsByExec = new Map<string, DetectedBrand[]>();
      const citsByExec = new Map<string, ExecutionCitation[]>();
      for (const r of detail) {
        if (r.kind === 'brand') {
          if (!brandsByExec.has(r.execution_id)) brandsByExec.set(r.execution_id, []);
          brandsByExec.get(r.execution_id)!.push({
            brand_name: r.name, brand_domain: r.domain, rank: num(r.rank), mention_count: num(r.mention_count),
            sentiment_score: r.sentiment_score == null ? null : num(r.sentiment_score), sentiment_label: r.sentiment_label,
            is_primary_brand: !!num(r.is_primary), brand_type: r.brand_type, context_sentence: r.context,
          });
        } else {
          if (!citsByExec.has(r.execution_id)) citsByExec.set(r.execution_id, []);
          citsByExec.get(r.execution_id)!.push({
            url: r.url, domain: r.domain, title: r.title, position: num(r.position),
            content_type: r.content_type, semantic_source_type: r.source_type,
          });
        }
      }
      for (const list of brandsByExec.values()) list.sort((a, b) => a.rank - b.rank);
      for (const list of citsByExec.values()) list.sort((a, b) => a.position - b.position);

      let enriched = execRows.map((ex) => {
        const detectedBrands = brandsByExec.get(ex.execution_id) || [];
        const citations = citsByExec.get(ex.execution_id) || [];
        const target = detectedBrands.find((b) => {
          if (normTarget && b.brand_domain && normalizeDomain(b.brand_domain) === normTarget) return true;
          if (targetBrandName && b.brand_name && b.brand_name.toLowerCase() === targetBrandName.toLowerCase()) return true;
          if (!brandName && !brandDomain && b.is_primary_brand) return true;
          return false;
        });
        const sentiment_score = target?.sentiment_score ?? null;
        const answer = bodies.get(ex.execution_id);
        return {
          id: ex.execution_id, prompt_id: ex.prompt_id, topic_id: ex.topic_id, workspace_id: workspaceId,
          model: ex.platform, prompt_text: promptText.get(ex.prompt_id) || '',
          response_text: answer?.response_text ?? '', markdown_response: answer?.markdown_response ?? '',
          ...(answer?.truncated ? { response_truncated: true } : {}),
          total_brands_detected: num(ex.total_brands_detected), status: ex.status, executed_at: ex.event_time,
          execution_duration_ms: num(ex.execution_duration_ms), cost_usd: num(ex.cost_usd),
          detected_brands: detectedBrands, citations, citation_count: citations.length,
          brand_mentioned: !!target,
          brand_cited: normTarget ? citations.some((c) => normalizeDomain(c.domain) === normTarget) : false,
          sentiment_score,
          sentiment_label: target?.sentiment_label ?? (sentiment_score !== null ? (sentiment_score >= 70 ? 'positive' : sentiment_score >= 40 ? 'neutral' : 'negative') : null),
          brand_rank: target?.rank ?? null,
          target_brand_name: targetBrandName, target_brand_domain: targetBrandDomain,
        };
      });

      if (search && search.trim()) {
        const s = search.toLowerCase();
        enriched = enriched.filter((ex) => ex.prompt_text?.toLowerCase().includes(s) || ex.response_text?.toLowerCase().includes(s));
      }
      return { executions: enriched, total: search ? enriched.length : totalCount };
    },
  }));
  return (body);
});

/** Light: stored previews (blob fallback only for rows without one). Full: the response bodies. */
async function loadBodies(
  db: Db, workspaceId: string, ids: string[], light: boolean,
): Promise<Map<string, ExecutionBody>> {
  const out = new Map<string, ExecutionBody>();
  if (!ids.length) return out;
  if (!light) {
    const blobs = await getBlobStore().getResponses(workspaceId, ids);
    for (const [id, b] of blobs) out.set(id, { response_text: b?.response_text ?? '', markdown_response: b?.markdown_response ?? '' });
    return out;
  }
  const { data, error } = await db.from('ai_prompt_executions').select('id, response_preview').eq('workspace_id', workspaceId).in('id', ids);
  // A failed preview read degrades to no bodies; the drawer still loads one when a row is opened.
  if (error) return out;
  const stored = new Map<string, string | null>((data ?? []).map((r) => [r.id, r.response_preview]));
  const previews = await previewsFor(workspaceId, ids, stored);
  for (const [id, p] of previews) out.set(id, { response_text: p.text, truncated: p.truncated });
  return out;
}
