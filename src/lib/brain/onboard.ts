/**
 * Brand Brain for a new workspace, built in the background from its website once onboarding knows
 * the URL: key pages, then empty profile fields, then items (docs/features/brand-brain.md). Every
 * step is safe to re-run: pages upsert by URL, profile fields fill only when empty, and known items
 * are skipped as duplicates. Strategy is left to the person; it is not on a website.
 */
import type { Db } from '@/lib/supabase/db';
import { getWebData } from '@/lib/web-data';
import { safeFetch } from '@/lib/security/safe-fetch';
import { normUrl, savePage } from '@/lib/content-index/page-row';
import { draftItems, draftProfile } from './draft';
import { addItems, knownItems } from './items';
import { learnFromProfile } from './learn';
import { MAX_AUTO_PAGES, pickKeyPaths, readWebsite } from './website';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

export interface Profile { brand_name: string | null; brand_url: string | null; about_the_brand: string | null; writing_style: string | null; image_style_guide: string | null; brand_colors: unknown; logo_url: string | null; icon_url: string | null; brand_fonts: unknown }

const siteUrl = (u: string) => (u.startsWith('http') ? u : `https://${u}`).replace(/\/+$/, '');
const pathOf = (u: string) => normUrl(u).replace(/^[^/]+/, '') || '/';

export async function loadProfile(db: Db, workspaceId: string): Promise<Profile | null> {
  const { data } = await db.from('brand_profiles').select('brand_name, brand_url, about_the_brand, writing_style, image_style_guide, brand_colors, logo_url, icon_url, brand_fonts').eq('workspace_id', workspaceId).maybeSingle();
  return (data as Profile | null) ?? null;
}

/** 1. The key pages, scraped into page_content. Returns the site's detected branding (its styleguide). */
export async function indexKeyPages(db: Db, workspaceId: string, url: string): Promise<{ pages: number; branding: unknown }> {
  const web = getWebData();
  const home = siteUrl(url);
  const host = normUrl(home).split('/')[0];
  const accounting = { via: 'usage' as const, workspaceId, feature: 'brand-brain' as const };
  const wlog = log.child({ workspace_id: workspaceId });

  // One map call lists the site's URLs; the key ones are chosen from paths alone. Without it the
  // home page is still read.
  const mapped = await web.mapSite(home, { limit: 500 }, accounting).catch((e) => {
    wlog.warn('brain/onboard: site map failed', { error: errorMessage(e) });
    return [];
  });
  const links = mapped.map((l) => l.url);
  const own = [...new Set(links.map((l) => l.split(/[?#]/)[0]).filter((l) => normUrl(l).split('/')[0] === host && pathOf(l) !== '/'))];
  const key = pickKeyPaths(own, pathOf);

  let saved = 0;
  // Colours, fonts and components, read from the rendered site alongside the pages.
  const branding = web.styleguide(home, accounting).catch((e) => {
    wlog.warn('brain/onboard: styleguide failed', { error: errorMessage(e) });
    return null;
  });
  await Promise.all([home, ...key].map(async (page) => {
    try {
      const res = await web.scrape(page, { formats: ['markdown'], mainContentOnly: true }, { ...accounting, meta: { url: page.slice(0, 300) } });
      const md = (res.markdown ?? '').trim();
      if (md.length < 80) return;
      await savePage(db, workspaceId, { url: page, markdown: md, title: res.metadata.title ?? null, description: res.metadata.description ?? null });
      saved++;
    } catch (e) {
      wlog.warn('brain/onboard: page scrape failed', { url: page.slice(0, 300), error: errorMessage(e) });
    }
  }));
  return { pages: saved, branding: await branding };
}

type Colour = { name: string; hex: string };
const hex = (v: unknown): string | null => (typeof v === 'string' && /^#?[0-9a-fA-F]{3,8}$/.test(v.trim()) ? (v.trim().startsWith('#') ? v.trim() : `#${v.trim()}`) : null);

/**
 * Brand colours: the site's detected branding first, else its theme-color and CSS variables.
 *
 * The styleguide names a site's brand colour `accent`, which is what a brand kit calls Primary.
 * Background and text are kept out: they are nearly always white and black.
 */
async function coloursOf(url: string, branding: unknown): Promise<Colour[]> {
  const c = ((branding as { colors?: Record<string, unknown> } | null)?.colors) ?? {};
  const fromBranding = ([['Primary', c.accent ?? c.primary], ['Secondary', c.secondary]] as [string, unknown][])
    .map(([name, v]) => ({ name, hex: hex(v) }))
    .filter((x): x is Colour => !!x.hex);
  if (fromBranding.length) return fromBranding;
  try {
    const res = await safeFetch(siteUrl(url), { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; OrchlyBot/1.0)' } }, { timeoutMs: 8000 });
    if (!res.ok) return [];
    const html = await res.text();
    const out: Colour[] = [];
    const theme = html.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i) ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']theme-color["']/i);
    if (theme && hex(theme[1])) out.push({ name: 'Primary', hex: hex(theme[1]) as string });
    for (const [name, keys] of [['Primary', ['--primary', '--color-primary', '--brand', '--brand-primary']], ['Secondary', ['--secondary', '--color-secondary']], ['Accent', ['--accent', '--color-accent']]] as const) {
      if (out.some((o) => o.name === name)) continue;
      for (const k of keys) {
        const m = html.match(new RegExp(`${k}\\s*:\\s*(#[0-9a-fA-F]{3,8})`, 'i'));
        if (m && hex(m[1])) { out.push({ name, hex: hex(m[1]) as string }); break; }
      }
    }
    return out;
  } catch {
    // Colours are a nicety; a site that will not load simply gets none.
    return [];
  }
}

/**
 * The fonts a site uses, from its styleguide: the h1's family for headings, the paragraph's for body.
 * Null when the styleguide has neither.
 */
function fontsOf(branding: unknown): { heading: string; body: string } | null {
  const t = (branding as { typography?: { headings?: { h1?: { fontFamily?: string }; h2?: { fontFamily?: string } }; p?: { fontFamily?: string } } } | null)?.typography;
  const clean = (f?: string) => (f ?? '').replace(/\s+Variable$/i, '').trim() || null;
  const heading = clean(t?.headings?.h1?.fontFamily ?? t?.headings?.h2?.fontFamily);
  const body = clean(t?.p?.fontFamily);
  return heading || body ? { heading: (heading ?? body) as string, body: (body ?? heading) as string } : null;
}

/**
 * The brand's look beyond colours: logo, icon and fonts, for whichever of them is still empty.
 */
export async function brandAssetsPatch(p: Profile, branding: unknown, workspaceId: string): Promise<Record<string, unknown>> {
  const patch: Record<string, unknown> = {};
  if (!p.brand_url) return patch;
  if (!p.brand_fonts) {
    const fonts = fontsOf(branding);
    if (fonts) patch.brand_fonts = fonts;
  }
  if (!p.logo_url || !p.icon_url) {
    const web = getWebData();
    const assets = await web.brand(p.brand_url, { via: 'usage', workspaceId, feature: 'brand-brain' }).catch((e) => {
      log.child({ workspace_id: workspaceId }).warn('brain/onboard: brand assets lookup failed', { error: errorMessage(e) });
      return null;
    });
    if (!p.logo_url && assets?.logo) patch.logo_url = assets.logo;
    if (!p.icon_url && assets?.icon) patch.icon_url = assets.icon;
  }
  return patch;
}

/** 2. Fill the profile fields nobody has written. Returns whether the overview was machine-written now. */
export async function fillProfile(db: Db, workspaceId: string, branding: unknown): Promise<{ filled: string[] }> {
  const p = await loadProfile(db, workspaceId);
  if (!p?.brand_url) return { filled: [] };
  const empty = (v: string | null) => !v || v.trim().length < 20;
  const patch: Record<string, unknown> = {};

  if (empty(p.about_the_brand) || empty(p.writing_style) || empty(p.image_style_guide)) {
    const { data } = await db.from('page_content').select('url, content, normalized_url').eq('workspace_id', workspaceId).limit(200);
    const rows = ((data ?? []) as { url: string; content: string | null; normalized_url: string }[])
      .filter((r) => (r.content ?? '').length > 80)
      .sort((a, b) => a.normalized_url.length - b.normalized_url.length)
      .slice(0, 1 + MAX_AUTO_PAGES)
      .map((r) => ({ url: r.url, text: (r.content ?? '').slice(0, 12_000) }));
    if (rows.length) {
      const drafted = await draftProfile(db, workspaceId, { brand: p.brand_name, url: p.brand_url, pages: rows, branding });
      if (empty(p.about_the_brand)) patch.about_the_brand = drafted.about_the_brand;
      if (empty(p.writing_style)) patch.writing_style = drafted.writing_style;
      if (empty(p.image_style_guide)) patch.image_style_guide = drafted.image_style_guide;
    }
  }
  if (!Array.isArray(p.brand_colors) || !p.brand_colors.length) {
    const colours = await coloursOf(p.brand_url, branding);
    if (colours.length) patch.brand_colors = colours;
  }
  Object.assign(patch, await brandAssetsPatch(p, branding, workspaceId));
  if (Object.keys(patch).length) {
    await db.from('brand_profiles').update({ ...patch, updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId);
  }
  return { filled: Object.keys(patch) };
}

/**
 * 3. Items from the pages, and from the overview when a person wrote it (a drafted one says nothing
 * the pages do not). Pages are read one at a time, so what is only said in passing across several of
 * them (who it serves, how the name is spelled) gets one focused pass over all of them together.
 */
export async function fillBrain(db: Db, workspaceId: string, overviewDrafted: boolean): Promise<{ website: number; profile: number }> {
  const site = await readWebsite(db, { workspaceId, first: true });
  const profile = overviewDrafted ? null : await learnFromProfile(db, workspaceId);
  let extra = 0;
  const known = await knownItems(db, workspaceId);
  const has = (section: string) => known.some((k) => k.section === section);
  const focus = ([['audience', 8], ['voice', 4]] as const).filter(([s]) => !has(s));
  if (focus.length) {
    const p = await loadProfile(db, workspaceId);
    const { data } = await db.from('page_content').select('normalized_url, content').eq('workspace_id', workspaceId).limit(50);
    const pages = ((data ?? []) as { normalized_url: string; content: string | null }[]).sort((a, b) => a.normalized_url.length - b.normalized_url.length);
    const text = pages.map((r) => `### ${r.normalized_url}\n${(r.content ?? '').slice(0, 8000)}`).join('\n\n');
    for (const [section, max] of focus) {
      const items = await draftItems(db, workspaceId, { text, brand: p?.brand_name, from: 'their own website (several key pages)', focus: section, max, known }).catch((e) => {
        log.child({ workspace_id: workspaceId }).warn('brain/onboard: focused drafting failed', { section, error: errorMessage(e) });
        return [];
      });
      if (!items.length) continue;
      const r = await addItems(db, { workspaceId, items, source: 'website', status: 'active', sourceRef: { url: pages[0]?.normalized_url } });
      extra += r.added.length;
    }
  }
  return { website: site.drafted + extra, profile: profile?.added.length ?? 0 };
}

/** All three steps in one call, for scripts (the background job runs them as separate retryable steps). */
export async function buildBrain(db: Db, workspaceId: string): Promise<{ pages: number; profile: string[]; website: number }> {
  const url = (await loadProfile(db, workspaceId))?.brand_url;
  if (!url) return { pages: 0, profile: [], website: 0 };
  const pages = await indexKeyPages(db, workspaceId, url);
  const profile = await fillProfile(db, workspaceId, pages.branding);
  const brain = await fillBrain(db, workspaceId, profile.filled.includes('about_the_brand'));
  return { pages: pages.pages, profile: profile.filled, website: brain.website };
}
