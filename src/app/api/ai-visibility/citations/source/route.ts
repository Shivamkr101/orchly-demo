/**
 * The Citations page's source drawer, for one domain or (with ?url=) one URL: header counts, the
 * daily citation share, cited pages, platforms and one page of the executions that cited it.
 * source_summary and source_responses run in one wave, then the page's execution_details and prompt
 * texts in a second. Cached whole under the 'visibility' data version.
 */

import type { PipeParams } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { queryPipe } from '@/lib/tinybird/query';
import { promptScopeFromRequest, promptIdsParam } from '@/lib/ai-visibility/prompt-tags';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { route, RouteError } from '@/lib/route';
import { trackedBrandsOf, promptTexts, dayBounds, filterValue, VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';

const num = (v: unknown) => (v == null ? 0 : Number(v));
/** Responses per page. Pages are by response; the UI groups them by prompt. */
const RPP = 25;

type Numeric = number | string | null;

/** source_responses: one execution that cited the source; `total` repeats the full count. */
interface SourceResponseRow { execution_id: string; prompt_id: string; platform: string; event_time: string; total?: Numeric }

/** execution_details, as read here: a detected brand (kind 'brand') or a citation. */
interface DetailRow {
  execution_id: string; kind: string; brand_id: string | null; name: string | null; domain: string | null;
  rank: Numeric; is_primary: Numeric;
}

/** source_summary: one row per `section`; `k` is the day, platform or page URL. */
interface SourceSummaryRow {
  section: 'overview' | 'exec_day' | 'day' | 'platform' | 'prompts' | 'page';
  k?: string; n?: Numeric; execs?: Numeric; citations?: Numeric; title?: string | null;
  content_type?: string | null; source_type?: string | null; first_seen?: string | null; last_seen?: string | null;
  url_count?: Numeric;
}

interface ResponseBrand { brand_name: string | null; brand_domain: string | null; rank: number; is_primary_brand: boolean }

export const GET = route({ cache: true }, async ({ req, db, workspaceId, ws, time }) => {
  const sp = req.nextUrl.searchParams;
  const domain = sp.get('domain') || '';
  const url = sp.get('url') || undefined;
  const topicId = sp.get('topic_id');
  const dateFrom = (sp.get('start_date') || '2000-01-01').slice(0, 10);
  const dateTo = (sp.get('end_date') || '2100-01-01').slice(0, 10);
  const model = sp.get('model');
  const view = sp.get('view'); // 'responses' returns only the paginated responses
  const respPage = Math.max(1, parseInt(sp.get('responses_page') || '1', 10));
  if (!domain) throw new RouteError(400, 'domain is required');

  const scopePromptIds = await time('scope', promptScopeFromRequest(db, workspaceId, sp));

  const tracked = trackedBrandsOf(ws);
  const domainByBrandId = new Map<string, string | null>(tracked.map((b) => [b.id, b.primary_domain ?? null]));
  const ownDom = normalizeDomain(tracked.find((b) => b.kind === 'own')?.primary_domain || null);

  const base: PipeParams = { workspace_id: workspaceId, domain, date_from: dateFrom, date_to: dateTo };
  if (url) base.url = url;
  if (filterValue(topicId)) base.topic_id = topicId;
  if (filterValue(model)) base.platform = model;
  Object.assign(base, promptIdsParam(scopePromptIds));

  const responsePage = async (grouped: boolean) => {
    const execs = await queryPipe<SourceResponseRow>('source_responses', {
      ...base, ...(grouped ? { grouped: 1 } : {}), limit: RPP, offset: (respPage - 1) * RPP,
    });
    return { execs, total: num(execs[0]?.total), responses: await enrichPage(execs) };
  };
  const enrichPage = async (pageExecs: SourceResponseRow[]) => {
    const ids = pageExecs.map((e) => e.execution_id);
    if (!ids.length) return [];
    const [pText, detail] = await Promise.all([
      promptTexts(db, workspaceId, pageExecs.map((e) => e.prompt_id)),
      queryPipe<DetailRow>('execution_details', { workspace_id: workspaceId, execution_ids: ids, ...dayBounds(pageExecs.map((e) => e.event_time)) }),
    ]);
    // The detected domain is often empty; the tracked brand's domain gives the UI a real favicon
    // instead of a guessed <name>.com.
    const bByExec = new Map<string, ResponseBrand[]>();
    const cByExec = new Map<string, Set<string>>();
    for (const r of detail) {
      if (r.kind === 'brand') {
        if (!bByExec.has(r.execution_id)) bByExec.set(r.execution_id, []);
        const canonicalDomain = r.brand_id ? domainByBrandId.get(r.brand_id) ?? null : null;
        bByExec.get(r.execution_id)!.push({ brand_name: r.name, brand_domain: r.domain || canonicalDomain || null, rank: num(r.rank), is_primary_brand: !!num(r.is_primary) });
      } else {
        if (!cByExec.has(r.execution_id)) cByExec.set(r.execution_id, new Set());
        const d = normalizeDomain(r.domain);
        if (d) cByExec.get(r.execution_id)!.add(d);
      }
    }
    for (const list of bByExec.values()) list.sort((a, b) => a.rank - b.rank);
    return pageExecs.map((e) => {
      const detected = bByExec.get(e.execution_id) || [];
      const target = detected.find((b) => (ownDom && b.brand_domain && normalizeDomain(b.brand_domain) === ownDom) || b.is_primary_brand);
      return {
        id: e.execution_id, prompt_id: e.prompt_id, prompt_text: pText.get(e.prompt_id) || '', model: e.platform, executed_at: e.event_time,
        brand_mentioned: !!target, brand_rank: target?.rank ?? null,
        brand_cited: ownDom ? (cByExec.get(e.execution_id)?.has(ownDom) ?? false) : false, detected_brands: detected,
      };
    });
  };

  const params = { ...base, workspace_id: undefined, page: respPage, view: view === 'responses' ? 'responses' : 'main' };

  // The pipe keeps a prompt's responses consecutive (prompts by their latest response), so the UI
  // can render group-header rows while paging by response.
  if (view === 'responses') {
    return time('view', withViewCache({
      workspaceId, domain: 'visibility', view: 'ai-citation-source:v2', params,
      ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS, isEmpty: (v) => !v.responses.length,
      compute: async () => {
        const r = await responsePage(true);
        return { responses: r.responses, responsesTotal: r.total };
      },
    }));
  }

  return time('view', withViewCache({
    workspaceId, domain: 'visibility', view: 'ai-citation-source:v2', params,
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS, isEmpty: (v) => !v.header.citations,
    compute: async () => {
      const [rows, page] = await Promise.all([queryPipe<SourceSummaryRow>('source_summary', base), responsePage(false)]);
      const ov: Partial<SourceSummaryRow> = rows.find((r) => r.section === 'overview') || {};
      const totalPerDay = new Map<string, number>();
      const citedPerDay = new Map<string, number>();
      const citsPerDay = new Map<string, number>();
      const platforms: { platform: string; count: number }[] = [];
      let prompts = 0;
      const pageRows: SourceSummaryRow[] = [];
      for (const r of rows) {
        if (r.section === 'exec_day') totalPerDay.set(String(r.k).slice(0, 10), num(r.n));
        else if (r.section === 'day') { citedPerDay.set(String(r.k).slice(0, 10), num(r.execs)); citsPerDay.set(String(r.k).slice(0, 10), num(r.citations)); }
        else if (r.section === 'platform') platforms.push({ platform: String(r.k), count: num(r.n) });
        else if (r.section === 'prompts') prompts = num(r.n);
        else if (r.section === 'page') pageRows.push(r);
      }
      const totalWorkspaceExecs = [...totalPerDay.values()].reduce((s, n) => s + n, 0);

      // Executions citing this source that day over all executions that day.
      const shareSeries = [...totalPerDay.keys()].sort((a, b) => a.localeCompare(b)).map((day) => {
        const cited = citedPerDay.get(day) || 0;
        const total = totalPerDay.get(day) || 0;
        return { date: day, share: total > 0 ? Math.round((cited / total) * 1000) / 10 : 0, citations: citsPerDay.get(day) || 0, cited, total };
      });

      let pages = pageRows.map((p) => ({
        url: p.k, title: p.title, contentType: p.content_type, sourceType: p.source_type,
        citations: num(p.citations),
        usedPct: totalWorkspaceExecs > 0 ? Math.round((num(p.citations) / totalWorkspaceExecs) * 100) : 0,
      }));
      if (url) pages = pages.filter((p) => p.url === url);
      pages.sort((a, b) => b.citations - a.citations);
      platforms.sort((a, b) => b.count - a.count);

      const header = {
        domain, url: url || null,
        title: null as string | null,
        sourceType: ov.source_type || '',
        contentType: ov.content_type || '',
        citations: num(ov.citations),
        citationShare: totalWorkspaceExecs > 0 ? Math.round((num(ov.citations) / totalWorkspaceExecs) * 1000) / 10 : 0,
        prompts,
        firstSeen: ov.first_seen || null,
        lastSeen: ov.last_seen || null,
        urlCount: num(ov.url_count),
        isOwnDomain: !!(ownDom && normalizeDomain(domain) === ownDom),
      };
      return { header, shareSeries, pages, platforms, responses: page.responses, responsesTotal: num(ov.execs) };
    },
  }));
});
