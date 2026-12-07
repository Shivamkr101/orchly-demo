/**
 * Tracked-brand lookup for workspace-scoped reads. `workspace_brands` holds thousands of discovered
 * brands and PostgREST caps a response at 1,000, so an unfiltered read can miss the own brand and
 * report a competitor's numbers under it. So: fetch only `own` + `competitor`, and return null rather
 * than substitute another brand. Readers of discovered brands page the table themselves.
 */

import type { Db } from '@/lib/supabase/db';
import { normalizeDomain } from '@/lib/brand-identity/normalize';

/** The kinds a workspace actually tracks, and the only ones the brand picker offers. */
const TRACKED_BRAND_KINDS = ['own', 'competitor'] as const;

export interface TrackedBrand {
  id: string;
  canonical_name: string | null;
  primary_domain: string | null;
  kind: string;
}

/**
 * Every brand the workspace tracks, bounded by how many competitors a user has added. Ordered so
 * repeated calls agree: own brand first, then competitors by name.
 */
export async function fetchTrackedBrands(supabase: Db, workspaceId: string): Promise<TrackedBrand[]> {
  const { data, error } = await supabase
    .from('workspace_brands')
    .select('id, canonical_name, primary_domain, kind')
    .eq('workspace_id', workspaceId)
    .eq('is_active', true)
    .in('kind', TRACKED_BRAND_KINDS)
    .order('kind', { ascending: true })
    .order('canonical_name', { ascending: true });

  if (error) throw new Error(error.message);
  return data ?? [];
}

/** The workspace's own brand, or null when none is configured. */
function findOwnBrand<T extends { kind: string }>(brands: T[]): T | null {
  return brands.find((b) => b.kind === 'own') ?? null;
}

/**
 * The brand a request asked for, by domain then by name, falling back to the own brand.
 *
 * Returns null rather than an arbitrary brand when nothing matches: showing a competitor's figures
 * labelled as the user's own brand is worse than showing nothing, because it looks correct.
 */
export function resolveTrackedBrand<T extends TrackedBrand>(
  brands: T[],
  opts: { domain?: string | null; name?: string | null } = {},
): T | null {
  const wantDomain = normalizeDomain(opts.domain);
  const wantName = (opts.name ?? '').trim().toLowerCase();

  if (wantDomain) {
    const hit = brands.find((b) => {
      const d = normalizeDomain(b.primary_domain);
      return d && d === wantDomain;
    });
    if (hit) return hit;
  }
  if (wantName) {
    const hit = brands.find((b) => (b.canonical_name ?? '').trim().toLowerCase() === wantName);
    if (hit) return hit;
  }
  return findOwnBrand(brands);
}
