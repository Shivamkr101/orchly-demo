import { z } from 'zod';
import { route, RouteError } from '@/lib/route';
import { envelope } from '@/lib/perception/api';
import { getBlobStore } from '@/lib/blob-store';
import { queryPipe } from '@/lib/tinybird/query';
import { loadBrandsAndFacts } from '@/lib/perception/context';
import { brandsNamedIn } from '@/lib/perception/extract';
import { flatten } from '@/lib/perception/normalize';

interface SourceRow { url: string; domain: string; title: string }

/**
 * One perception answer in full, in the shape the shared answer drawer reads (ResponseDetailDrawer):
 * the body, the prompt, the platform and date, the tracked brands it names in order, and its citations.
 */
export const GET = route({
  params: z.object({ id: z.string().regex(/^[0-9a-f-]{36}$/i, 'Invalid answer id') }), cache: true,
}, async ({ params: { id }, db, workspaceId }) => {
  const { data: row } = await db
    .from('perception_answers')
    .select('id, platform, completed_at, created_at, status, perception_prompts(text, type)')
    .eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
  if (!row) throw new RouteError(404, 'Answer not found');
  // A to-one embed: PostgREST returns an object, the generated types say a list. Read either.
  const prompt: { text: string | null; type: string | null } | undefined = [row.perception_prompts].flat()[0];
  const [body, citations, base] = await Promise.all([
    getBlobStore().getResponse(workspaceId, id),
    queryPipe<SourceRow>('perception_sources', { workspace_id: workspaceId, answer_id: id, limit: 50 }),
    loadBrandsAndFacts(db, workspaceId),
  ]);
  const text = body?.markdown_response || body?.response_text || '';
  const brands = [...(base.own ? [base.own] : []), ...base.competitors];
  const named = brandsNamedIn(flatten(text), brands);
  const byId = new Map(brands.map((b) => [b.id, b]));
  return envelope({
    id,
    prompt_text: prompt?.text ?? '',
    prompt_type: prompt?.type ?? null,
    model: row.platform,
    executed_at: row.completed_at ?? row.created_at,
    response_text: text,
    brand_mentioned: !!base.own && named.includes(base.own.id),
    brand_rank: base.own ? named.indexOf(base.own.id) + 1 || null : null,
    detected_brands: named.map((bid, i) => {
      const b = byId.get(bid)!;
      return { brand_name: b.name, brand_domain: b.domain, is_primary_brand: b.isOwn, rank: i + 1 };
    }),
    citations: citations.map((c) => ({ url: c.url, domain: c.domain, title: c.title })),
  });
});
