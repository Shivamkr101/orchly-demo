/**
 * Shared pieces of the AI-visibility read routes (docs/platform/tinybird.md): tracked brands and topics
 * from the workspace context, filter and window helpers, and the view TTL. Brands and topics come from
 * the context (Redis), so a warm request touches no Postgres. The 'visibility' data version is bumped
 * once per landed execution batch (inngest/ai-visibility/data-version.ts), which makes the long TTL safe.
 */
import type { WorkspaceContext, ContextBrand } from '@/lib/workspace-context';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import type { TrackedBrand } from './workspace-brands';
import { utcDay } from '@/lib/dates/utc';
import type { Db } from '@/lib/supabase/db';

/** View TTL for AI-visibility payloads. The data version, not the TTL, decides freshness. */
export const VISIBILITY_VIEW_TTL_SECONDS = 6 * 60 * 60;

/**
 * Tracked brands from the context in the order fetchTrackedBrands returns them (kind ascending, then
 * name: competitors first, own last), so payloads that list brands keep their historical order.
 */
export function trackedBrandsOf(ctx: Pick<WorkspaceContext, 'trackedBrands'>): TrackedBrand[] {
  const rows = ctx.trackedBrands.map((b: ContextBrand) => ({
    id: b.brand_id, canonical_name: b.name, primary_domain: b.domain, kind: b.kind,
  }));
  return [...rows.filter((b) => b.kind !== 'own'), ...rows.filter((b) => b.kind === 'own')];
}

export function ownBrandOf(ctx: Pick<WorkspaceContext, 'trackedBrands'>): TrackedBrand | null {
  return trackedBrandsOf(ctx).find((b) => b.kind === 'own') ?? null;
}

/** A tracked brand by domain (normalized), else null. */
export function brandByDomain(ctx: Pick<WorkspaceContext, 'trackedBrands'>, domain: string | null | undefined): TrackedBrand | null {
  const nd = normalizeDomain(domain || '');
  if (!nd) return null;
  return trackedBrandsOf(ctx).find((b) => normalizeDomain(b.primary_domain || '') === nd) ?? null;
}

export function topicNamesOf(ctx: Pick<WorkspaceContext, 'topics'>): Map<string, string> {
  return new Map(ctx.topics.map((t) => [t.id, t.name]));
}

/** 'all', empty and absent all mean "no filter". */
export const filterValue = (v: string | null | undefined) => (v && v !== 'all' ? v : undefined);

const DAY_MS = 86_400_000;

/** The window of the same length ending the day before `from` (both inclusive, yyyy-MM-dd). */
export function previousWindow(from: string, to: string): { from: string; to: string } {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const prevEnd = start - DAY_MS;
  return { from: utcDay(prevEnd - (end - start)), to: utcDay(prevEnd) };
}

/**
 * Which of `normalizedUrls` have been scanned successfully (citation_pages is a global page store).
 *
 * One round trip: the citation_pages_scanned RPC takes the whole list in a POST body. Where that
 * function is missing (PostgREST answers PGRST202 / 42883) it falls back to parallel batches.
 */
export async function scannedUrls(db: Db, normalizedUrls: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const urls = [...new Set(normalizedUrls.filter(Boolean))];
  if (!urls.length) return out;
  const { data, error } = await db.rpc('citation_pages_scanned', { p_urls: urls });
  if (!error) {
    for (const r of (data ?? []) as Array<string | { normalized_url: string }>) {
      out.add(typeof r === 'string' ? r : r.normalized_url);
    }
    return out;
  }
  const batches: PromiseLike<{ data: unknown }>[] = [];
  for (let i = 0; i < urls.length; i += 150) {
    batches.push(db.from('citation_pages').select('normalized_url')
      .eq('scrape_status', 'success').in('normalized_url', urls.slice(i, i + 150)));
  }
  for (const res of await Promise.all(batches)) {
    for (const p of (res.data ?? []) as { normalized_url: string }[]) out.add(p.normalized_url);
  }
  return out;
}

/** Prompt texts by id, pinned to the workspace. One query. */
export async function promptTexts(db: Db, workspaceId: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return out;
  const { data } = await db.from('ai_prompts').select('id, prompt_text').eq('workspace_id', workspaceId).in('id', unique);
  for (const p of (data ?? []) as { id: string; prompt_text: string | null }[]) out.set(p.id, p.prompt_text || '');
  return out;
}

/** Min and max yyyy-MM-dd of a list of timestamps, for the exec_from / exec_to pipe bounds. */
export function dayBounds(times: Array<string | null | undefined>): { exec_from?: string; exec_to?: string } {
  const days = times.map((t) => String(t ?? '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return days.length ? { exec_from: days[0], exec_to: days[days.length - 1] } : {};
}
