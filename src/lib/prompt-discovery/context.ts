/**
 * What the engine knows about the brand, loaded in one round of parallel reads.
 *
 * Takes whatever exists, richest first: the business profile (what they sell, to whom, where), the
 * brand profile's own description, Brand Brain facts, then any website text the caller passed (the
 * onboarding scrape), and finally just the name and domain. Nothing here is required.
 */

import { promptLimit } from '@/lib/tracking';
import { BASE_PLATFORMS } from '@/lib/entitlements/platforms';
import { entitledPlatforms } from '@/lib/entitlements/server';
import { bareHost } from '@/lib/url';
import type { Json } from '@/types/database';
import type { BusinessProfile } from '@/lib/brand/business-profile';
import type { Db } from '@/lib/supabase/db';

export interface BrandContext {
  brandName: string;
  domain: string | null;
  /** Own brand names and aliases: what makes a prompt "branded". */
  brandNames: string[];
  competitors: string[];
  /** Everything known about the business, as prompt-ready text. Empty when nothing is known. */
  block: string;
  primaryMarket: { country: string | null; language: string | null };
  existingTopics: { id: string; name: string }[];
  existingPrompts: string[];
  allowedModels: string[];
  remaining: number | null;
}

const clip = (s: string | null | undefined, n: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The stored business profile, which an older save may have left partial. */
function storedProfile(v: Json | undefined): Partial<BusinessProfile> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<BusinessProfile>) : null;
}

function businessProfileBlock(p: Partial<BusinessProfile> | null): string {
  if (!p) return '';
  const offers = Array.isArray(p.offers) ? p.offers.map((o) => `- ${o.name}: ${clip(o.description, 200)}`).join('\n') : '';
  return [
    p.summary ? `Summary: ${clip(p.summary, 400)}` : '',
    p.business_model ? `Business model: ${String(p.business_model).replace('_', ' ')}` : '',
    offers ? `Offers:\n${offers}` : '',
    p.audience ? `Audience: ${clip(p.audience, 400)}` : '',
    Array.isArray(p.differentiators) && p.differentiators.length ? `Differentiators: ${p.differentiators.slice(0, 6).join('; ')}` : '',
    Array.isArray(p.not_offered) && p.not_offered.length ? `Does NOT offer: ${p.not_offered.join(', ')}` : '',
    p.market?.scope === 'local' && p.market?.service_area?.length ? `Serves: ${p.market.service_area.join('; ')}` : '',
  ].filter(Boolean).join('\n');
}

export async function loadBrandContext(
  db: Db,
  workspaceId: string,
  siteContent?: string,
  hint?: { name?: string; domain?: string },
): Promise<BrandContext> {
  const [profileRes, brandsRes, topicsRes, promptsRes, brainRes, entitled, limit] = await Promise.all([
    db.from('brand_profiles').select('brand_name, brand_url, about_the_brand, primary_market, primary_language, aliases, business_profile').eq('workspace_id', workspaceId).maybeSingle(),
    db.from('workspace_brands').select('id, canonical_name, primary_domain, kind').eq('workspace_id', workspaceId).eq('is_active', true).in('kind', ['own', 'competitor']),
    db.from('ai_topics').select('id, name').eq('workspace_id', workspaceId).order('created_at'),
    db.from('ai_prompts').select('prompt_text').eq('workspace_id', workspaceId).limit(5000),
    db.from('brain_items').select('section, content').eq('workspace_id', workspaceId).eq('scope', 'workspace').in('section', ['company', 'products', 'audience']).eq('status', 'active').limit(40),
    entitledPlatforms(db, workspaceId),
    promptLimit(db, workspaceId).catch(() => null),
  ]);

  const profile: Partial<NonNullable<typeof profileRes.data>> = profileRes.data ?? {};
  const brands = (brandsRes.data ?? []) as { id: string; canonical_name: string; primary_domain: string | null; kind: string }[];
  const own = brands.find((b) => b.kind === 'own');

  const { data: aliasRows } = own
    ? await db.from('workspace_brand_aliases').select('alias').eq('brand_id', own.id)
    : { data: [] as { alias: string }[] };

  const brandName = own?.canonical_name || profile.brand_name || hint?.name?.trim() || '';
  const domain = own?.primary_domain || bareHost(profile.brand_url) || bareHost(hint?.domain);
  // The same names the database's branding rule reads (own brand + its aliases), so review shows the
  // label that will be stored. Before the brand row exists (early onboarding) the profile stands in;
  // seeding the brand relabels the workspace's prompts anyway.
  const brandNames = (own
    ? [own.canonical_name, ...((aliasRows ?? []) as { alias: string }[]).map((a) => a.alias)]
    : [brandName, ...(Array.isArray(profile.aliases) ? profile.aliases : []), ...(domain ? [domain] : [])]
  ).filter(Boolean);

  const brain = ((brainRes.data ?? []) as { section: string; content: string }[]).map((b) => `- (${b.section}) ${clip(b.content, 240)}`).join('\n');
  const block = [
    `Brand: ${brandName || 'unknown'}${domain ? ` (${domain})` : ''}`,
    businessProfileBlock(storedProfile(profile.business_profile)),
    profile.about_the_brand ? `About: ${clip(profile.about_the_brand, 1200)}` : '',
    brain ? `Known facts:\n${brain}` : '',
    // The site's own words, only when nothing better exists (onboarding, before the profile is drafted).
    !profile.business_profile && !profile.about_the_brand && siteContent ? `From the website:\n${clip(siteContent, 5000)}` : '',
  ].filter(Boolean).join('\n\n');

  return {
    brandName,
    domain,
    brandNames,
    competitors: brands.filter((b) => b.kind === 'competitor').map((b) => b.canonical_name).filter(Boolean),
    block,
    primaryMarket: { country: profile.primary_market || null, language: profile.primary_language || null },
    existingTopics: (topicsRes.data ?? []) as { id: string; name: string }[],
    existingPrompts: ((promptsRes.data ?? []) as { prompt_text: string }[]).map((p) => p.prompt_text),
    allowedModels: entitled.length ? entitled : [...BASE_PLATFORMS],
    remaining: limit?.remaining_prompts != null ? Math.max(0, limit.remaining_prompts) : null,
  };
}
