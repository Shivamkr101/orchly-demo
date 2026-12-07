import { distance } from 'fastest-levenshtein';
import { normalizeDomain, normalizeName, nameSlug } from './normalize';
import { createTtlInstanceCache } from '@/lib/cache/ttl-instance-cache';
import { log } from '@/lib/log';
import { sqlNull, type Db } from '@/lib/supabase/db';

/**
 * Brand identity resolver.
 *
 * Maps a detected brand (name and/or observed domain) to a canonical, stable brand_id within a
 * workspace, so aliases (hubspot.com / app.hubspot.com / "HubSpot CRM") roll up to ONE brand and
 * analytics in Tinybird can key on brand_id. Resolution order (deterministic-first, cheap-first):
 *
 *   1. exact alias match (normalized domain, then normalized name)  -> known brand
 *   2. fuzzy name match against the workspace's existing brands       -> attach as a new alias
 *   3. create a new 'discovered' brand                                -> new brand_id
 *
 * Role (own/competitor/discovered) is NOT used as identity; it lives on the brand row and is
 * returned for convenience. The resolver loads the workspace's brand+alias map once and caches it
 * for the lifetime of the instance (one per execution batch is ideal).
 */

export type BrandKind = 'own' | 'competitor' | 'discovered';

export interface ResolvedBrand {
  brandId: string;
  canonicalName: string;
  primaryDomain: string | null;
  kind: BrandKind;
  isPrimary: boolean; // kind === 'own'
  isNew: boolean;     // newly created discovered brand this run
  matchMethod: 'alias_domain' | 'alias_name' | 'fuzzy_name' | 'created';
}

interface BrandRow {
  id: string;
  canonical_name: string;
  primary_domain: string | null;
  kind: BrandKind;
}

interface AliasRow {
  brand_id: string;
  alias: string;
  alias_type: string;
}

/**
 * Decode brand_resolver_snapshot's compact shape:
 * {"brands": [[id, canonical_name, primary_domain, kind]], "aliases": [[brand_id, alias, alias_type]]}.
 * Accepts a string too, in case the client hands back unparsed json.
 */
export function parseBrandSnapshot(raw: unknown): { brands: BrandRow[]; aliases: AliasRow[] } {
  const obj = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { brands?: unknown[][]; aliases?: unknown[][] } | null;
  const brands = (obj?.brands ?? []).map(([id, canonical_name, primary_domain, kind]) => ({
    id: id as string,
    canonical_name: canonical_name as string,
    primary_domain: (primary_domain as string | null) ?? null,
    kind: kind as BrandKind,
  }));
  const aliases = (obj?.aliases ?? []).map(([brand_id, alias, alias_type]) => ({
    brand_id: brand_id as string,
    alias: alias as string,
    alias_type: alias_type as string,
  }));
  return { brands, aliases };
}

const FUZZY_MAX_DISTANCE_RATIO = 0.18; // <=18% edit distance of the longer string => same brand

export class BrandResolver {
  private byDomain = new Map<string, string>();   // normalized domain -> brandId
  private byName = new Map<string, string>();      // normalized name   -> brandId
  private bySlug = new Map<string, string>();      // name slug         -> brandId
  private brands = new Map<string, BrandRow>();    // brandId -> row
  private nameAliasesByBrand = new Map<string, Set<string>>(); // brandId -> raw name aliases (for gazetteer)
  private loaded = false;

  constructor(
    private readonly supabase: Db,
    private readonly workspaceId: string,
  ) {}

  /**
   * Fetch ALL rows for a workspace-scoped table, paging past Supabase's 1000-row default.
   * Critical for big workspaces (Orchly has thousands of brands): a truncated load leaves alias
   * entries pointing at brand_ids that aren't in the brands map -> toResolved() crashes.
   */
  /*
   * Pages the whole table. This resolver is the one place that legitimately needs EVERY brand,
   * discovered included, because it matches detected names against everything already known. A
   * truncated read here does not show wrong numbers, it makes the detector fail to recognise a brand
   * it already has and insert a duplicate, so completeness matters more than elsewhere.
   *
   * Two things are guaranteed rather than left to coincidence:
   *
   *   1. Advance by the rows actually returned, and stop only on an empty page. Stopping on a short
   *      page is only correct while PAGE equals PostgREST's max-rows (both 1,000); lowering max-rows
   *      in project settings would then silently truncate every load to one page.
   *   2. Order by a unique column. Postgres gives no ordering guarantee for LIMIT/OFFSET without an
   *      ORDER BY, so pages could overlap or skip rows once anything wrote concurrently. The detector
   *      inserts discovered brands while scans run, which is exactly that case.
   */
  private async fetchAll<T>(table: 'workspace_brands' | 'workspace_brand_aliases', columns: string): Promise<T[]> {
    const PAGE = 1000;
    const out: T[] = [];
    for (let from = 0; ; ) {
      const { data, error } = await this.supabase
        .from(table)
        .select(columns)
        .eq('workspace_id', this.workspaceId)
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw new Error(`BrandResolver.load ${table}: ${error.message}`);
      const rows = (data ?? []) as T[];
      out.push(...rows);
      if (rows.length === 0) break;
      from += rows.length;
    }
    return out;
  }

  /**
   * Every brand and alias in one round trip (brand_resolver_snapshot). The largest workspace needed
   * 10 sequential 1,000-row pages, about 3 s cold; the RPC is one ~85 ms statement, returns a single
   * json value that max-rows cannot truncate, and reads one consistent snapshot. Returns null when
   * the function is unavailable (not yet migrated), so the caller falls back to paging.
   */
  private async fetchSnapshot(): Promise<{ brands: BrandRow[]; aliases: AliasRow[] } | null> {
    const { data, error } = await this.supabase.rpc('brand_resolver_snapshot', { p_workspace_id: this.workspaceId });
    if (error || !data) {
      if (error) log.warn('snapshot RPC unavailable, paging instead', { detail: error.message });
      return null;
    }
    return parseBrandSnapshot(data);
  }

  /** Load the workspace's canonical brands + aliases into memory. Idempotent. */
  async load(): Promise<void> {
    if (this.loaded) return;
    const snapshot = await this.fetchSnapshot();
    const [brands, aliases] = snapshot
      ? [snapshot.brands, snapshot.aliases]
      : await Promise.all([
          this.fetchAll<BrandRow>('workspace_brands', 'id, canonical_name, primary_domain, kind'),
          this.fetchAll<AliasRow>('workspace_brand_aliases', 'brand_id, alias, alias_type'),
        ]);

    const addNameAlias = (brandId: string, raw: string) => {
      if (!this.nameAliasesByBrand.has(brandId)) this.nameAliasesByBrand.set(brandId, new Set());
      if (raw?.trim()) this.nameAliasesByBrand.get(brandId)!.add(raw.trim());
    };

    // Known brands (own > competitor) outrank 'discovered' for a shared name/domain. Process
    // discovered first so own/competitor overwrite them in the lookup maps. This mirrors the DB
    // precedence in upsert_workspace_brand and stops a discovered squatter from shadowing the own
    // brand in-memory (which made every "your brand" widget read zero).
    const kindRank = (k: BrandKind) => (k === 'own' ? 2 : k === 'competitor' ? 1 : 0);
    const sortedBrands = [...((brands ?? []) as BrandRow[])].sort((a, b) => kindRank(a.kind) - kindRank(b.kind));
    for (const b of sortedBrands) {
      this.brands.set(b.id, b);
      const n = normalizeName(b.canonical_name);
      if (n) { this.byName.set(n, b.id); const s = nameSlug(b.canonical_name); if (s) this.bySlug.set(s, b.id); }
      addNameAlias(b.id, b.canonical_name);
      const d = normalizeDomain(b.primary_domain);
      if (d) this.byDomain.set(d, b.id);
    }
    // An alias may overwrite an existing mapping unless doing so would demote a known brand to a
    // discovered one (e.g. a discovered brand's stray alias colliding with the own brand's name).
    const canOverride = (currentId: string | undefined, brandId: string): boolean => {
      if (!currentId || currentId === brandId) return true;
      const cur = this.brands.get(currentId);
      const nxt = this.brands.get(brandId);
      if (!cur || !nxt) return true;
      return kindRank(nxt.kind) >= kindRank(cur.kind);
    };
    for (const a of (aliases ?? []) as AliasRow[]) {
      if (a.alias_type === 'domain') {
        const d = normalizeDomain(a.alias);
        if (d && canOverride(this.byDomain.get(d), a.brand_id)) this.byDomain.set(d, a.brand_id);
      } else {
        const n = normalizeName(a.alias);
        if (n && canOverride(this.byName.get(n), a.brand_id)) {
          this.byName.set(n, a.brand_id);
          const s = nameSlug(a.alias); if (s && canOverride(this.bySlug.get(s), a.brand_id)) this.bySlug.set(s, a.brand_id);
        }
        addNameAlias(a.brand_id, a.alias);
      }
    }
    this.loaded = true;
  }

  private toResolved(brandId: string, method: ResolvedBrand['matchMethod']): ResolvedBrand {
    const b = this.brands.get(brandId)!;
    return {
      brandId,
      canonicalName: b.canonical_name,
      primaryDomain: b.primary_domain,
      kind: b.kind,
      isPrimary: b.kind === 'own',
      isNew: false,
      matchMethod: method,
    };
  }

  /** Fuzzy-match a normalized name against known brand names. Returns brandId or null. */
  private fuzzyMatch(name: string): string | null {
    const slug = name.replace(/\s+/g, '');
    if (this.bySlug.has(slug) && this.brands.has(this.bySlug.get(slug)!)) return this.bySlug.get(slug)!; // slug-exact
    let best: { id: string; ratio: number } | null = null;
    for (const [candidate, id] of this.byName) {
      if (!this.brands.has(id)) continue; // skip stray aliases
      const longer = Math.max(candidate.length, name.length);
      if (longer === 0) continue;
      // quick length gate to avoid O(n) edit distance on obviously different strings
      if (Math.abs(candidate.length - name.length) / longer > FUZZY_MAX_DISTANCE_RATIO) continue;
      const ratio = distance(candidate, name) / longer;
      if (ratio <= FUZZY_MAX_DISTANCE_RATIO && (!best || ratio < best.ratio)) best = { id, ratio };
    }
    return best?.id ?? null;
  }

  /**
   * Resolve a detected brand to a canonical brand_id. Creates a 'discovered' brand if unknown.
   * Pass the observed domain ONLY if it was actually seen (e.g. a citation source); never a guess.
   */
  async resolve(detectedName?: string | null, observedDomain?: string | null): Promise<ResolvedBrand | null> {
    if (!this.loaded) await this.load();
    const nName = normalizeName(detectedName);
    const nDom = normalizeDomain(observedDomain);
    if (!nName && !nDom) return null;

    // 1. exact alias (ignore stray aliases whose brand row isn't loaded)
    if (nDom && this.byDomain.has(nDom) && this.brands.has(this.byDomain.get(nDom)!)) return this.toResolved(this.byDomain.get(nDom)!, 'alias_domain');
    if (nName && this.byName.has(nName) && this.brands.has(this.byName.get(nName)!)) return this.toResolved(this.byName.get(nName)!, 'alias_name');

    // 2. fuzzy name
    if (nName) {
      const fuzzy = this.fuzzyMatch(nName);
      if (fuzzy) {
        // record the new alias so future lookups are exact
        await this.addAlias(fuzzy, nName, 'name', detectedName);
        return this.toResolved(fuzzy, 'fuzzy_name');
      }
    }

    // 3. create discovered brand (via the SECURITY DEFINER upsert; also seeds aliases)
    // An unknown name or domain is NULL, never an empty string, which would be stored as an alias.
    const { data, error } = await this.supabase.rpc('upsert_workspace_brand', {
      p_workspace_id: this.workspaceId,
      p_kind: 'discovered',
      p_name: detectedName ?? sqlNull,
      p_domain: observedDomain ?? sqlNull,
      p_aliases: [],
      p_alias_domains: [],
    });
    if (error) throw new Error(`BrandResolver.resolve create: ${error.message}`);
    const brandId = data as unknown as string;

    // hydrate caches
    const row: BrandRow = {
      id: brandId,
      canonical_name: detectedName?.trim() || nDom || 'unknown',
      primary_domain: nDom ?? null,
      kind: 'discovered',
    };
    this.brands.set(brandId, row);
    if (nName) { this.byName.set(nName, brandId); const s = nameSlug(detectedName); if (s) this.bySlug.set(s, brandId); }
    if (nDom) this.byDomain.set(nDom, brandId);

    return { ...this.toResolved(brandId, 'created'), isNew: true };
  }

  /** Attach an alias to an existing brand (best-effort; updates cache + persists). */
  private async addAlias(brandId: string, normalized: string, type: 'name' | 'domain', raw?: string | null) {
    if (type === 'name') { this.byName.set(normalized, brandId); const s = nameSlug(raw ?? normalized); if (s) this.bySlug.set(s, brandId); }
    else this.byDomain.set(normalized, brandId);
    const { error } = await this.supabase
      .from('workspace_brand_aliases')
      .upsert(
        { workspace_id: this.workspaceId, brand_id: brandId, alias: normalized, alias_type: type },
        { onConflict: 'workspace_id,alias,alias_type', ignoreDuplicates: true },
      );
    if (error) log.warn('addAlias failed (non-fatal)', { detail: error.message });
  }

  /**
   * Match an EXISTING brand by observed domain and/or name WITHOUT creating one.
   * Used for citation sources, where we only want to attribute to brands we already track.
   */
  matchExisting(name?: string | null, domain?: string | null): string | null {
    const nDom = normalizeDomain(domain);
    if (nDom && this.byDomain.has(nDom)) return this.byDomain.get(nDom)!;
    const nName = normalizeName(name);
    if (nName && this.byName.has(nName)) return this.byName.get(nName)!;
    return null;
  }

  /**
   * Find the brand whose known name (canonical or alias, incl. discovered) is the LONGEST leading
   * prefix of the given text. Used to attribute a shopping product title ("Ray Ban Wayfarer
   * Sunglasses") to its brand without minting a junk brand from the whole title. Returns brandId|null.
   * Matches on the normalized form, on a whole-token boundary (so "Ray" doesn't match "Raymond").
   */
  matchLongestNamePrefix(text?: string | null): string | null {
    const norm = normalizeName(text);
    if (!norm) return null;
    let best: { id: string; len: number } | null = null;
    for (const [name, id] of this.byName) {
      if (!this.brands.has(id)) continue;
      if (norm === name || norm.startsWith(name + ' ')) {
        if (!best || name.length > best.len) best = { id, len: name.length };
      }
    }
    return best?.id ?? null;
  }

  /** Look up a cached brand by id (canonical name + kind). Null if not loaded. */
  getBrand(brandId: string): { canonicalName: string; kind: BrandKind } | null {
    const b = this.brands.get(brandId);
    return b ? { canonicalName: b.canonical_name, kind: b.kind } : null;
  }

  /** The workspace's own brand id, if any (cached after load). */
  getOwnBrandId(): string | null {
    for (const b of this.brands.values()) if (b.kind === 'own') return b.id;
    return null;
  }

  /** The own brand's primary domain (normalized), if any. */
  getOwnPrimaryDomain(): string | null {
    for (const b of this.brands.values()) if (b.kind === 'own') return normalizeDomain(b.primary_domain);
    return null;
  }

  /**
   * Known brands (own + competitors) with their name aliases, for the grounded-detector gazetteer.
   * Discovered brands are excluded (we don't gazetteer-match them; the LLM rediscovers them).
   */
  getKnownBrandInputs(): { name: string; nameAliases: string[]; isPrimary: boolean }[] {
    const out: { name: string; nameAliases: string[]; isPrimary: boolean }[] = [];
    for (const b of this.brands.values()) {
      if (b.kind !== 'own' && b.kind !== 'competitor') continue;
      const aliases = Array.from(this.nameAliasesByBrand.get(b.id) ?? []);
      if (!aliases.includes(b.canonical_name)) aliases.push(b.canonical_name);
      out.push({ name: b.canonical_name, nameAliases: aliases, isPrimary: b.kind === 'own' });
    }
    return out;
  }
}

// Short-TTL shared instance per workspace — Inngest runs a workspace's prompts in bursts, so this
// avoids reloading the full brand + alias map from Postgres on every single execution.
const _brandResolverCache = createTtlInstanceCache<BrandResolver>(60_000);

export function getBrandResolver(supabase: Db, workspaceId: string): Promise<BrandResolver> {
  return _brandResolverCache(workspaceId, async () => {
    const r = new BrandResolver(supabase, workspaceId);
    await r.load();
    return r;
  });
}
