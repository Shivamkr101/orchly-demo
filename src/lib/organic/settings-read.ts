/**
 * Reads the Organic dashboard needs beside its cards, shared by their own routes and the overview so
 * the first screen is one request. Settings are read live because a saved term must show at once;
 * the brand split is per-pipe cached under a key that carries the resolved brand terms.
 */
import { resolveSegmentParams } from '@/lib/gsc/dashboard';
import { cachedReader, gscKpis, type GscIds } from './views';
import type { Db } from '@/lib/supabase/db';

export async function readOrganicSettings(admin: Db, workspaceId: string) {
  const [branded, clusters, groups, profile] = await Promise.all([
    admin.from('gsc_branded_keywords').select('id, term').eq('workspace_id', workspaceId).order('created_at'),
    admin.from('gsc_topic_clusters').select('id, name, keywords').eq('workspace_id', workspaceId).order('created_at'),
    admin.from('gsc_content_groups').select('id, name, match, rules').eq('workspace_id', workspaceId).order('created_at'),
    admin.from('brand_profiles').select('brand_name, aliases').eq('workspace_id', workspaceId).maybeSingle(),
  ]);

  const suggestions = new Set<string>();
  const p = profile.data as { brand_name?: string | null; aliases?: unknown } | null;
  if (p?.brand_name) suggestions.add(String(p.brand_name).toLowerCase());
  for (const a of (Array.isArray(p?.aliases) ? p.aliases : [])) if (a) suggestions.add(String(a).toLowerCase());
  const existing = new Set(((branded.data ?? []) as { term: string }[]).map((b) => b.term.toLowerCase()));

  return {
    branded: branded.data ?? [],
    clusters: clusters.data ?? [],
    groups: groups.data ?? [],
    brandedSuggestions: [...suggestions].filter((s) => !existing.has(s)),
  };
}

/** KPIs for every search, branded only and non-branded, under the page's other filters. */
export async function gscBrandSplit(ids: GscIds & { admin: Db }, sp: URLSearchParams) {
  const variant = async (branded: 'all' | 'branded' | 'non_branded') => {
    const v = new URLSearchParams(sp);
    v.delete('branded');
    if (branded !== 'all') v.set('branded', branded);
    const seg = await resolveSegmentParams(ids.admin, ids.workspaceId, v);
    return (await gscKpis(ids, v, seg, cachedReader)).kpis;
  };
  const [all, branded, nonBranded] = await Promise.all([variant('all'), variant('branded'), variant('non_branded')]);
  return { all, branded, nonBranded };
}
