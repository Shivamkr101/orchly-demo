import type { Db } from '@/lib/supabase/db';
import { distance } from 'fastest-levenshtein';
import { normalizeDomain, normalizeName, nameSlug } from '@/lib/brand-identity/normalize';
import { createTtlInstanceCache } from '@/lib/cache/ttl-instance-cache';
import { log } from '@/lib/log';
import { fetchAllPages } from '@/lib/supabase/fetch-all';

/**
 * Merchant (retailer) identity resolver, the shopping analogue of BrandResolver. Maps a purchasing
 * option's website name + buy-link domain to a canonical, stable merchant_id within a workspace, so
 * "Macy's" / "macys.com" roll up to ONE merchant and Tinybird can key on merchant_id.
 *
 * Resolution order (domain-first, since retailers are domain-stable):
 *   1. exact domain alias   2. exact name alias   3. fuzzy name   4. create via upsert_workspace_merchant
 *
 * Loads the workspace's merchants + aliases once and caches for the instance lifetime.
 */

const FUZZY_MAX_DISTANCE_RATIO = 0.18;
const DOMAIN_LABEL = /^(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
/** Stems shorter than this are too generic to match a name against ("ab.it"). */
const MIN_STEM = 5;

/** "zefiropiscine.it" -> "zefiropiscine", "robot-piscina.it" -> "robotpiscina". */
function domainStem(domain: string): string {
  return domain.split('.')[0].replace(/[^a-z0-9]/g, '');
}

interface MerchantRow {
  id: string;
  canonical_name: string;
  primary_domain: string | null;
}

export interface ResolvedMerchant {
  merchantId: string;
  canonicalName: string;
  primaryDomain: string | null;
}

export class MerchantResolver {
  private byDomain = new Map<string, string>();
  private byName = new Map<string, string>();
  private bySlug = new Map<string, string>();
  private merchants = new Map<string, MerchantRow>();
  /** Domain stem -> merchant, or null when two merchants share a stem (then it is not used). */
  private byStem = new Map<string, string | null>();
  private loaded = false;

  private indexDomain(domain: string, merchantId: string) {
    this.byDomain.set(domain, merchantId);
    const stem = domainStem(domain);
    if (stem.length < MIN_STEM) return;
    const prev = this.byStem.get(stem);
    this.byStem.set(stem, prev === undefined || prev === merchantId ? merchantId : null);
  }

  constructor(
    private readonly supabase: Db,
    private readonly workspaceId: string,
  ) {}

  async load(): Promise<void> {
    if (this.loaded) return;
    // Uncapped, and ordered so no row shifts between pages.
    const all = { maxRows: Number.POSITIVE_INFINITY };
    const [merchants, aliases] = await Promise.all([
      fetchAllPages((from, to) => this.supabase.from('workspace_merchants')
        .select('id, canonical_name, primary_domain').eq('workspace_id', this.workspaceId).order('id').range(from, to), all),
      fetchAllPages((from, to) => this.supabase.from('workspace_merchant_aliases')
        .select('merchant_id, alias, alias_type').eq('workspace_id', this.workspaceId).order('id').range(from, to), all),
    ]);
    for (const m of merchants) {
      this.merchants.set(m.id, m);
      const n = normalizeName(m.canonical_name);
      if (n) { this.byName.set(n, m.id); const s = nameSlug(m.canonical_name); if (s) this.bySlug.set(s, m.id); }
      // Older rows were created from a bare-domain label ("zefiropiscine.it") with no primary_domain.
      const d = normalizeDomain(m.primary_domain) ?? (DOMAIN_LABEL.test(m.canonical_name.trim()) ? normalizeDomain(m.canonical_name) : null);
      if (d) this.indexDomain(d, m.id);
    }
    for (const a of aliases) {
      if (a.alias_type === 'domain') {
        const d = normalizeDomain(a.alias);
        if (d) this.indexDomain(d, a.merchant_id);
      } else {
        const n = normalizeName(a.alias);
        if (n) { this.byName.set(n, a.merchant_id); const s = nameSlug(a.alias); if (s) this.bySlug.set(s, a.merchant_id); }
      }
    }
    this.loaded = true;
  }

  private toResolved(id: string): ResolvedMerchant {
    const m = this.merchants.get(id)!;
    return { merchantId: id, canonicalName: m.canonical_name, primaryDomain: m.primary_domain };
  }

  private fuzzyMatch(name: string): string | null {
    const slug = name.replace(/\s+/g, '');
    if (this.bySlug.has(slug) && this.merchants.has(this.bySlug.get(slug)!)) return this.bySlug.get(slug)!;
    let best: { id: string; ratio: number } | null = null;
    for (const [candidate, id] of this.byName) {
      if (!this.merchants.has(id)) continue;
      const longer = Math.max(candidate.length, name.length);
      if (longer === 0) continue;
      if (Math.abs(candidate.length - name.length) / longer > FUZZY_MAX_DISTANCE_RATIO) continue;
      const ratio = distance(candidate, name) / longer;
      if (ratio <= FUZZY_MAX_DISTANCE_RATIO && (!best || ratio < best.ratio)) best = { id, ratio };
    }
    return best?.id ?? null;
  }

  /**
   * Resolve a retailer to a canonical merchant_id. Creates one (via the SECURITY DEFINER upsert) when
   * unknown. Pass both the website label and the observed buy-link domain when available.
   */
  async resolve(name?: string | null, observedDomain?: string | null): Promise<ResolvedMerchant | null> {
    if (!this.loaded) await this.load();
    const nName = normalizeName(name);
    const nDom = normalizeDomain(observedDomain);
    if (!nName && !nDom) return null;

    if (nDom && this.byDomain.has(nDom) && this.merchants.has(this.byDomain.get(nDom)!)) return this.toResolved(this.byDomain.get(nDom)!);
    if (nName && this.byName.has(nName) && this.merchants.has(this.byName.get(nName)!)) return this.toResolved(this.byName.get(nName)!);

    // A name with no domain ("ZefiroPiscine", "Zefiro Piscine") against a known retailer domain.
    if (nName && !nDom) {
      const stemId = this.byStem.get(nName.replace(/\s+/g, ''));
      if (stemId && this.merchants.has(stemId)) {
        await this.addAlias(stemId, nName, 'name');
        return this.toResolved(stemId);
      }
    }

    if (nName) {
      const fuzzy = this.fuzzyMatch(nName);
      if (fuzzy) {
        await this.addAlias(fuzzy, nName, 'name');
        return this.toResolved(fuzzy);
      }
    }

    const { data, error } = await this.supabase.rpc('upsert_workspace_merchant', {
      p_workspace_id: this.workspaceId,
      // The function reads '' as absent, the same as null.
      p_name: name ?? '',
      p_domain: observedDomain ?? '',
      p_aliases: [],
      p_alias_domains: [],
    });
    if (error) throw new Error(`MerchantResolver.resolve create: ${error.message}`);
    const merchantId = data;

    const row: MerchantRow = { id: merchantId, canonical_name: name?.trim() || nDom || 'unknown', primary_domain: nDom ?? null };
    this.merchants.set(merchantId, row);
    if (nName) { this.byName.set(nName, merchantId); const s = nameSlug(name); if (s) this.bySlug.set(s, merchantId); }
    if (nDom) this.indexDomain(nDom, merchantId);
    return this.toResolved(merchantId);
  }

  private async addAlias(merchantId: string, normalized: string, type: 'name' | 'domain') {
    if (type === 'name') this.byName.set(normalized, merchantId);
    else this.byDomain.set(normalized, merchantId);
    const { error } = await this.supabase
      .from('workspace_merchant_aliases')
      .upsert(
        { workspace_id: this.workspaceId, merchant_id: merchantId, alias: normalized, alias_type: type },
        { onConflict: 'workspace_id,alias,alias_type', ignoreDuplicates: true },
      );
    if (error) log.warn('merchant alias upsert failed', { workspace_id: this.workspaceId, error: error.message });
  }
}

// Shared per workspace for a minute, so each ingest does not reload the whole merchant table.
const _merchantResolverCache = createTtlInstanceCache<MerchantResolver>(60_000);

export function getMerchantResolver(supabase: Db, workspaceId: string): Promise<MerchantResolver> {
  return _merchantResolverCache(workspaceId, async () => {
    const r = new MerchantResolver(supabase, workspaceId);
    await r.load();
    return r;
  });
}
