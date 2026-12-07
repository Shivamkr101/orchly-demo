/**
 * PageSpeed Insights for the pages that matter. One Lighthouse run takes 15-40s and a key allows
 * 25,000 a day, so a crawl tests pinned pages, the home page, then the top pages by clicks and AI
 * citations, up to PAGESPEED_PAGES. Mobile and desktop both, since a page can be fast on one only.
 * Field data (CrUX) is what Google ranks on and lab data explains it, so both are kept.
 */
import { pool } from './pool';
import { log } from '@/lib/log';
import { errorMessage } from '@/lib/errors';

/**
 * Pages per crawl. Two runs a page (mobile, desktop) at ~20s each, 5 pages at once: about three
 * minutes of the crawl, and 40 of the key's 25,000 daily calls. Testing every page would not fit:
 * 1,000 sites of 500 pages is a million calls a week and an hour per crawl.
 */
const PAGESPEED_PAGES = 20;
const CONCURRENCY = 5;
const TIMEOUT_MS = 90_000;

type Strategy = 'mobile' | 'desktop';

/** One page tested both ways. Either can be null when that run failed. */
export interface PageSpeed {
  mobile: PageSpeedRun | null;
  desktop: PageSpeedRun | null;
}

interface PageSpeedRun {
  /** Lighthouse performance score, 0-100. */
  performance: number;
  lab: { lcpMs: number; cls: number; tbtMs: number; fcpMs: number; speedIndexMs: number };
  /** Real-visitor Core Web Vitals (p75) for this URL, when Google has enough of them. */
  field: { category: 'FAST' | 'AVERAGE' | 'SLOW' | null; lcpMs: number | null; inpMs: number | null; cls: number | null } | null;
  fetchedAt: string;
}

// The dedicated key first (its own 25,000 a day); the YouTube key's Google project also has the
// PageSpeed API enabled, so it covers environments without one. Without any key Google's shared
// anonymous quota runs out daily.
const apiKey = () => process.env.PAGESPEED_INSIGHTS_API_KEY || process.env.YOUTUBE_API_KEY || '';

/** Both runs of one page, side by side. Null when neither worked (or there is no key). */
export async function runPageSpeed(url: string): Promise<PageSpeed | null> {
  if (!apiKey()) return null;
  const [mobile, desktop] = await Promise.all([
    runOne(url, 'mobile').catch((e) => { log.warn('PageSpeed read failed', { url, strategy: 'mobile', error: errorMessage(e) }); return null; }),
    runOne(url, 'desktop').catch((e) => { log.warn('PageSpeed read failed', { url, strategy: 'desktop', error: errorMessage(e) }); return null; }),
  ]);
  return mobile || desktop ? { mobile, desktop } : null;
}

async function runOne(url: string, strategy: Strategy, retried = false): Promise<PageSpeedRun | null> {
  const q = new URLSearchParams({ url, strategy, category: 'performance', key: apiKey() });
  const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  // Over the per-100-seconds rate (several crawls at once): wait it out once.
  if (res.status === 429 && !retried) {
    await new Promise((r) => setTimeout(r, 20_000));
    return runOne(url, strategy, true);
  }
  if (!res.ok) throw new Error(`PageSpeed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const d = await res.json();
  const lr = d.lighthouseResult;
  const score = lr?.categories?.performance?.score;
  if (score == null) return null;
  const audit = (k: string) => Number(lr.audits?.[k]?.numericValue ?? 0);
  // Only this URL's own field data: origin-wide numbers would say nothing about this page.
  const le = d.loadingExperience;
  const m = le && !le.origin_fallback ? le.metrics ?? {} : {};
  const p75 = (k: string) => (m[k]?.percentile != null ? Number(m[k].percentile) : null);
  const hasField = Object.keys(m).length > 0;
  return {
    performance: Math.round(score * 100),
    lab: {
      lcpMs: Math.round(audit('largest-contentful-paint')),
      cls: Math.round(audit('cumulative-layout-shift') * 1000) / 1000,
      tbtMs: Math.round(audit('total-blocking-time')),
      fcpMs: Math.round(audit('first-contentful-paint')),
      speedIndexMs: Math.round(audit('speed-index')),
    },
    field: hasField ? {
      category: le.overall_category ?? null,
      lcpMs: p75('LARGEST_CONTENTFUL_PAINT_MS'),
      inpMs: p75('INTERACTION_TO_NEXT_PAINT'),
      // CrUX reports CLS x100.
      cls: p75('CUMULATIVE_LAYOUT_SHIFT_SCORE') != null ? p75('CUMULATIVE_LAYOUT_SHIFT_SCORE')! / 100 : null,
    } : null,
    fetchedAt: new Date().toISOString(),
  };
}

/** Runs several, keyed by URL. A page that fails is left out; the audit goes on without it. */
export async function runPageSpeedMany(urls: string[]): Promise<Record<string, PageSpeed>> {
  const out: Record<string, PageSpeed> = {};
  await pool(urls, CONCURRENCY, async (url) => {
    const r = await runPageSpeed(url);
    if (r) out[url] = r;
  }, (url, e) => log.warn('PageSpeed read failed', { url, error: errorMessage(e) }));
  return out;
}

/**
 * Which pages to test: pinned first, then the home page, then by clicks plus citations. Only pages
 * that loaded as HTML, since Lighthouse on a redirect or a 404 measures nothing useful.
 */
export function pickPageSpeedTargets(
  pages: { url: string; pageKey: string; statusCode: number }[],
  opts: { pinned: string[]; rootUrl: string; outcomes: Map<string, { clicks: number; citations: number }> },
): string[] {
  const ok = pages.filter((p) => p.statusCode === 200);
  const pinned = new Set(opts.pinned.map((u) => u.replace(/\/$/, '')));
  const root = opts.rootUrl.replace(/\/$/, '');
  const weight = (p: (typeof ok)[number]) => {
    if (pinned.has(p.url.replace(/\/$/, ''))) return Number.MAX_SAFE_INTEGER;
    if (p.url.replace(/\/$/, '') === root) return Number.MAX_SAFE_INTEGER - 1;
    const o = opts.outcomes.get(p.pageKey);
    return o ? o.clicks + o.citations * 10 : 0;
  };
  return ok
    .map((p) => ({ url: p.url, w: weight(p) }))
    .sort((a, b) => b.w - a.w)
    .slice(0, PAGESPEED_PAGES)
    .map((p) => p.url);
}
