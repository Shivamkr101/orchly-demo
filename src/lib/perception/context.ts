import { allowedPlatforms, type Platform } from '@/lib/entitlements/platforms';
import { entitledPlatforms } from '@/lib/entitlements/server';
import { scanDayOf } from './normalize';
import type { CheckableFact, PerceptionBrand, PerceptionSettings } from './types';
import type { Db } from '@/lib/supabase/db';

/** Competitors that get their own evaluate prompt when the workspace has not picked any. */
const DEFAULT_COMPETITORS = 5;

/**
 * Platforms asked by default, in order of preference, before the plan filter. Google AI Overviews
 * is left out: it shows no overview for most evaluation-style questions, so it would mostly buy
 * empty scrapes. Perplexity sits late: its Bright Data scrape fails far more often than the others.
 * Users can pick any platform in settings.
 */
const DEFAULT_PLATFORM_ORDER: Platform[] = ['chatgpt', 'gemini', 'google-ai-mode', 'perplexity', 'claude'];
const DEFAULT_PLATFORM_COUNT = 3;

/** Only company and product facts are checkable. Audience pain points and strategy are not facts about the brand. */
export const CHECKABLE_SECTIONS = ['company', 'products'] as const;
const MAX_FACTS = 80;

export interface PerceptionContext {
  workspaceId: string;
  settings: PerceptionSettings;
  own: PerceptionBrand | null;
  /** All active tracked competitors, for recognising names in answers. */
  competitors: PerceptionBrand[];
  /** The competitors that get evaluate / head-to-head prompts. */
  featured: PerceptionBrand[];
  facts: CheckableFact[];
  platforms: Platform[];
}

type BrandRow = { id: string; canonical_name: string; primary_domain: string | null; kind: string; created_at: string };

/** Settings row, created with defaults the first time it is asked for. */
export async function ensureSettings(db: Db, workspaceId: string): Promise<PerceptionSettings> {
  const { data } = await db.from('perception_settings').select('*').eq('workspace_id', workspaceId).maybeSingle();
  if (data) return data as PerceptionSettings;
  const { data: market } = await db.from('brand_profiles').select('primary_market').eq('workspace_id', workspaceId).maybeSingle();
  const country = normaliseCountry((market as { primary_market?: string } | null)?.primary_market);
  const { data: created, error } = await db
    .from('perception_settings')
    .upsert({ workspace_id: workspaceId, scan_day: scanDayOf(workspaceId), country }, { onConflict: 'workspace_id', ignoreDuplicates: true })
    .select('*')
    .maybeSingle();
  if (error) throw new Error(`perception settings: ${error.message}`);
  if (created) return created as PerceptionSettings;
  const { data: again } = await db.from('perception_settings').select('*').eq('workspace_id', workspaceId).single();
  return again as PerceptionSettings;
}

const COUNTRIES = new Set(['US', 'GB', 'CA', 'AU', 'DE', 'FR', 'IN', 'JP', 'BR', 'MX', 'ES', 'IT', 'NL', 'SE', 'SG', 'AE']);
function normaliseCountry(v?: string | null): string {
  const c = (v ?? '').trim().toUpperCase();
  if (c === 'UK') return 'GB';
  return COUNTRIES.has(c) ? c : 'US';
}

export async function loadPerceptionContext(db: Db, workspaceId: string): Promise<PerceptionContext> {
  const settings = await ensureSettings(db, workspaceId);
  const [base, entitled] = await Promise.all([
    loadBrandsAndFacts(db, workspaceId),
    entitledPlatforms(db, workspaceId),
  ]);
  const picked = new Set(settings.competitor_ids ?? []);
  const featured = picked.size
    ? base.competitors.filter((c) => picked.has(c.id))
    : base.competitors.slice(0, DEFAULT_COMPETITORS);
  return {
    workspaceId,
    settings,
    ...base,
    featured,
    platforms: resolvePlatforms(settings.platforms, entitled),
  };
}

/** Own brand, active competitors (with name aliases) and checkable facts. No settings needed. */
export async function loadBrandsAndFacts(db: Db, workspaceId: string): Promise<{
  own: PerceptionBrand | null;
  competitors: PerceptionBrand[];
  facts: CheckableFact[];
}> {
  const [brandsRes, factsRes] = await Promise.all([
    db.from('workspace_brands').select('id, canonical_name, primary_domain, kind, created_at')
      .eq('workspace_id', workspaceId).eq('is_active', true).in('kind', ['own', 'competitor']).order('created_at'),
    db.from('brain_items').select('id, section, content')
      .eq('workspace_id', workspaceId).eq('scope', 'workspace').eq('kind', 'fact').eq('status', 'active')
      .eq('fact_check', true).in('section', CHECKABLE_SECTIONS as unknown as string[])
      .is('superseded_by', null).order('sort').limit(MAX_FACTS),
  ]);

  const rows = (brandsRes.data ?? []) as BrandRow[];
  const ids = rows.map((r) => r.id);
  const { data: aliasRows } = ids.length
    ? await db.from('workspace_brand_aliases').select('brand_id, alias, alias_type').in('brand_id', ids)
    : { data: [] as { brand_id: string; alias: string; alias_type: string }[] };
  const aliasesBy = new Map<string, string[]>();
  for (const a of (aliasRows ?? []) as { brand_id: string; alias: string; alias_type: string }[]) {
    if (a.alias_type !== 'name') continue;
    aliasesBy.set(a.brand_id, [...(aliasesBy.get(a.brand_id) ?? []), a.alias]);
  }
  const toBrand = (r: BrandRow): PerceptionBrand => ({
    id: r.id,
    name: r.canonical_name,
    domain: r.primary_domain,
    isOwn: r.kind === 'own',
    aliases: Array.from(new Set([r.canonical_name, ...(aliasesBy.get(r.id) ?? [])].filter(Boolean))),
  });
  const ownRow = rows.find((r) => r.kind === 'own');
  return {
    own: ownRow ? toBrand(ownRow) : null,
    competitors: rows.filter((r) => r.kind === 'competitor').map(toBrand),
    facts: (factsRes.data ?? []) as CheckableFact[],
  };
}

/** The platforms a run asks: the user's choice or the default order, always within the plan. */
export function resolvePlatforms(chosen: string[], entitled: string[]): Platform[] {
  if (chosen?.length) return allowedPlatforms(chosen, entitled);
  return allowedPlatforms(DEFAULT_PLATFORM_ORDER, entitled).slice(0, DEFAULT_PLATFORM_COUNT);
}
