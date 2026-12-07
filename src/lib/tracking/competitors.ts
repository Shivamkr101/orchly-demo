/**
 * Competitors: one write path. `ai_competitors` is primary; the `sync_competitor` trigger mirrors
 * active rows into `workspace_brands` for the analytics pipes, so nothing inserts there directly (a
 * competitor written there shows in analytics but never on the Competitors page). Domains are
 * normalised as the page does, and an existing competitor is reactivated rather than duplicated.
 */
import { TrackingError } from './prompts';
import { invalidateWorkspaceContext } from '@/lib/workspace-context';
import { bareHost } from '@/lib/url';
import type { Db } from '@/lib/supabase/db';
import type { TablesUpdate } from '@/types/database';

export interface Competitor { id: string; name: string | null; domain: string; is_active: boolean; aliases?: string[]; alias_domains?: string[] }


export async function trackCompetitor(
  db: Db,
  { workspaceId, name, domain, aliases = [], aliasDomains = [], onExisting = 'reactivate' }: {
    workspaceId: string; name?: string | null; domain: string; aliases?: string[]; aliasDomains?: string[];
    /** The page refuses a duplicate; agents and the API treat it as "already tracked". */
    onExisting?: 'reactivate' | 'conflict';
  },
): Promise<{ competitor: Competitor; created: boolean }> {
  const clean = bareHost(domain);
  if (!clean) throw new TrackingError('validation_error', "A competitor needs its domain (e.g. example.com).");

  const { data: existing } = await db
    .from('ai_competitors').select('id, name, domain, is_active, aliases, alias_domains')
    .eq('workspace_id', workspaceId).eq('domain', clean).limit(1).maybeSingle();
  if (existing) {
    const row = existing as Competitor;
    if (onExisting === 'conflict') throw new TrackingError('conflict', 'This competitor already exists.');
    if (!row.is_active) {
      // An UPDATE fires the mirror trigger too, so the brand comes back in analytics as well.
      await db.from('ai_competitors').update({ is_active: true }).eq('id', row.id);
      await invalidateWorkspaceContext(workspaceId);
      row.is_active = true;
    }
    return { competitor: row, created: false };
  }

  const { data, error } = await db
    .from('ai_competitors')
    .insert({ workspace_id: workspaceId, name: name?.trim() || null, domain: clean, aliases, alias_domains: aliasDomains, is_active: true })
    .select('id, name, domain, is_active, aliases, alias_domains')
    .single();
  if (error) throw new Error(error.message);
  await invalidateWorkspaceContext(workspaceId); // the mirror trigger changed the tracked brands
  return { competitor: data as Competitor, created: true };
}

/** Tracked competitors (active unless asked otherwise), alphabetical. */
export async function listCompetitors(db: Db, { workspaceId, includeInactive = false }: { workspaceId: string; includeInactive?: boolean }): Promise<Competitor[]> {
  let q = db.from('ai_competitors').select('id, name, domain, is_active, aliases, alias_domains').eq('workspace_id', workspaceId).order('name');
  if (!includeInactive) q = q.eq('is_active', true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as Competitor[];
}

/**
 * A competitor by id, domain or name in this workspace. Ambiguous names are an error listing the
 * candidates, so an agent asks which one rather than guessing.
 */
export async function resolveCompetitor(db: Db, { workspaceId, ref }: { workspaceId: string; ref: string }): Promise<Competitor> {
  const r = String(ref ?? '').trim();
  if (!r) throw new TrackingError('validation_error', 'Which competitor? Give its name, domain or id.');
  const all = await listCompetitors(db, { workspaceId, includeInactive: true });
  const byId = all.find((c) => c.id === r);
  if (byId) return byId;
  const dom = bareHost(r);
  const byDomain = all.filter((c) => c.domain === dom);
  if (byDomain.length === 1) return byDomain[0];
  const byName = all.filter((c) => (c.name ?? '').toLowerCase() === r.toLowerCase());
  if (byName.length === 1) return byName[0];
  const loose = all.filter((c) => (c.name ?? '').toLowerCase().includes(r.toLowerCase()) || c.domain.includes(r.toLowerCase()));
  if (loose.length === 1) return loose[0];
  if (loose.length > 1) {
    throw new TrackingError('conflict', `"${r}" matches ${loose.length} competitors: ${loose.slice(0, 8).map((c) => `${c.name ?? c.domain} (${c.domain})`).join(', ')}. Say which one.`);
  }
  throw new TrackingError('not_found', `No competitor matches "${r}".`);
}

/** Edit a competitor: name, domain (normalised, unique in the workspace), aliases. */
export async function updateCompetitor(
  db: Db,
  { workspaceId, ref, name, domain, aliases, aliasDomains }: { workspaceId: string; ref: string; name?: string | null; domain?: string; aliases?: string[]; aliasDomains?: string[] },
): Promise<Competitor> {
  const c = await resolveCompetitor(db, { workspaceId, ref });
  const row: TablesUpdate<'ai_competitors'> = {};
  if (name !== undefined) row.name = name?.trim() || null;
  if (domain !== undefined) {
    const clean = bareHost(domain);
    if (!clean) throw new TrackingError('validation_error', 'That is not a domain.');
    const { data: clash } = await db.from('ai_competitors').select('id').eq('workspace_id', workspaceId).eq('domain', clean).neq('id', c.id).limit(1).maybeSingle();
    if (clash) throw new TrackingError('conflict', 'A competitor with this domain already exists.');
    row.domain = clean;
  }
  if (aliases !== undefined) row.aliases = aliases.map((a) => a.trim()).filter(Boolean);
  if (aliasDomains !== undefined) row.alias_domains = aliasDomains.map((d) => bareHost(d)).filter((d): d is string => !!d);
  if (!Object.keys(row).length) throw new TrackingError('validation_error', 'Nothing to change.');
  const { data, error } = await db.from('ai_competitors').update(row).eq('id', c.id).select('id, name, domain, is_active, aliases, alias_domains').single();
  if (error) throw new Error(error.message);
  await invalidateWorkspaceContext(workspaceId);
  return data as Competitor;
}

/**
 * Stop tracking competitors. Deleted, as the page does; the mirror trigger demotes each brand to
 * "discovered" (migration 20260919100000), so its history stays and it leaves the competitor views.
 */
export async function removeCompetitors(db: Db, { workspaceId, refs }: { workspaceId: string; refs: string[] }): Promise<{ removed: Competitor[] }> {
  const list = await Promise.all(refs.map((ref) => resolveCompetitor(db, { workspaceId, ref })));
  const unique = [...new Map(list.map((c) => [c.id, c])).values()];
  const { error } = await db.from('ai_competitors').delete().eq('workspace_id', workspaceId).in('id', unique.map((c) => c.id));
  if (error) throw new Error(error.message);
  await invalidateWorkspaceContext(workspaceId);
  return { removed: unique };
}

/**
 * Brands AI engines mention in this workspace's answers that are not tracked yet, most mentioned
 * first. The Competitors page's suggestions and the agent's discovery are this one function.
 */
export async function discoverCompetitors(
  db: Db,
  { workspaceId, days = 30, limit = 25 }: { workspaceId: string; days?: number; limit?: number },
): Promise<{ name: string; domain: string; mention_count: number }[]> {
  const { cachedQueryPipe } = await import('@/lib/tinybird/query');
  const [{ data: brand }, tracked, detected] = await Promise.all([
    db.from('brand_profiles').select('brand_url').eq('workspace_id', workspaceId).maybeSingle(),
    listCompetitors(db, { workspaceId, includeInactive: true }),
    cachedQueryPipe<{ name: string; domain: string; mention_count: number }>('discovered_brands_recent', { workspace_id: workspaceId, days }),
  ]);
  const skip = new Set(tracked.map((c) => c.domain.toLowerCase()));
  const own = bareHost((brand as { brand_url?: string } | null)?.brand_url);
  if (own) skip.add(own);
  return detected
    .filter((b) => b.domain && !skip.has(bareHost(b.domain) ?? ''))
    .slice(0, limit)
    .map((b) => ({ name: b.name, domain: b.domain.toLowerCase(), mention_count: Number(b.mention_count) || 0 }));
}
