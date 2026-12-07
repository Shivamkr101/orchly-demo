'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiKpis, OrganicKpis, AiTrafficSummary } from '@/lib/home/summary';
import { DEFAULT_HOME_RANGE, HOME_RANGES, type HomeRange } from '@/lib/home/range';
import posthog from 'posthog-js';

export interface HomeSummary {
  ai: AiKpis | null;
  organic: OrganicKpis | null;
  aiTraffic: AiTrafficSummary | null;
  /** Parts added by paid features (lib/home/sections), by key. */
  sections: Record<string, unknown>;
}

/** The window-dependent half. Sections do not move when the range does. */
type HomeAnalytics = Pick<HomeSummary, 'ai' | 'organic' | 'aiTraffic'>;

const EMPTY: HomeSummary = { ai: null, organic: null, aiTraffic: null, sections: {} };

/*
 * Last result per workspace AND window, kept for the life of the tab (memory for in-app
 * navigation, sessionStorage so a reload survives too). Coming back to Home paints this
 * immediately while the request below replaces it, so a return visit never shows skeletons.
 *
 * Keyed by window because the range picker would otherwise be the one control on the page that
 * cannot be undone cheaply: look at 7 days, look back at 30, and 30 would be refetched even though
 * it was on screen a second ago. With the key, every window is fetched at most once per visit and
 * every switch back is instant.
 */
const lastSummary = new Map<string, HomeSummary>();
const cacheKey = (slug: string, range: HomeRange) => `${slug}:${range}`;
const storageKey = (slug: string, range: HomeRange) => `orchly:home-summary:v2:${slug}:${range}`;

function readLast(slug: string, range: HomeRange): HomeSummary | null {
  const hit = lastSummary.get(cacheKey(slug, range));
  if (hit) return hit;
  try {
    const raw = sessionStorage.getItem(storageKey(slug, range));
    return raw ? (JSON.parse(raw) as HomeSummary) : null;
  } catch {
    return null;
  }
}

function writeLast(slug: string, range: HomeRange, summary: HomeSummary) {
  lastSummary.set(cacheKey(slug, range), summary);
  try { sessionStorage.setItem(storageKey(slug, range), JSON.stringify(summary)); } catch { /* storage unavailable */ }
}

export interface HomeSummaryState {
  /** Null until the first response for this workspace. */
  data: HomeSummary | null;
  range: HomeRange;
  setRange: (r: HomeRange) => void;
  /** A window nobody has looked at yet is on its way; the previous one is still on screen. */
  refreshing: boolean;
  /** Warm the windows not yet in the tab. Called when the picker opens, not on page load. */
  prefetchRanges: () => void;
}

/** The Home dashboard's data from /api/home/summary, for one window at a time. */
export function useHomeSummary(workspaceSlug?: string | null): HomeSummaryState {
  const [range, setRange] = useState<HomeRange>(DEFAULT_HOME_RANGE);
  // In-app navigation paints from memory on the first frame. The map is only written in the
  // browser, so a server render always starts empty and matches; sessionStorage is read after mount.
  const [data, setData] = useState<HomeSummary | null>(
    () => (workspaceSlug && lastSummary.get(cacheKey(workspaceSlug, DEFAULT_HOME_RANGE))) || null,
  );
  const [refreshing, setRefreshing] = useState(false);
  /* Windows already requested this mount, so opening the picker twice does not ask twice. */
  const asked = useRef<Set<string>>(new Set());
  /* The workspace whose full bundle has been fetched. See the effect for what turns on it. */
  const bundled = useRef<string | null>(null);

  useEffect(() => {
    if (!workspaceSlug) return;
    const cached = readLast(workspaceSlug, range);
    /*
     * A cached window paints at once and is refreshed behind the screen; an uncached one leaves
     * whatever is showing in place and dims it. Only a cold first visit gets skeletons, which is
     * the one time there is genuinely nothing to show.
     */
    if (cached) setData(cached);
    setRefreshing(!cached);

    let cancelled = false;
    asked.current.add(String(range));

    /*
     * The bundle once per workspace; every later window is the analytics alone.
     *
     * Only the stat strip moves when the range does. The sections (agent counts, review queue) are the
     * same rows whichever window is selected, and they are the expensive half: two live Supabase
     * queries, ~600ms from iad1 to us-west-1. Refetching them on every flick between 7 and 30 days
     * would be that cost paid over and over to replace data with a copy of itself.
     */
    const first = bundled.current !== workspaceSlug;
    const url = first
      ? `/api/home/summary?workspace=${encodeURIComponent(workspaceSlug)}&range=${range}`
      : `/api/home/summary?workspace=${encodeURIComponent(workspaceSlug)}&range=${range}&only=analytics`;

    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`home summary ${r.status}`))))
      .then((json: HomeSummary | HomeAnalytics) => {
        if (first) bundled.current = workspaceSlug;
        setData((prev) => {
          // An analytics-only response carries no sections, so they come from what is already on
          // screen rather than being blanked out by the spread.
          const next: HomeSummary = first
            ? (json as HomeSummary)
            : { ...(json as HomeAnalytics), sections: prev?.sections ?? {} };
          writeLast(workspaceSlug, range, next);
          return cancelled ? prev : next;
        });
        if (!cancelled) setRefreshing(false);
      })
      .catch((e) => {
        posthog.captureException(e, { source: 'home-summary' });
        // Keep whatever is showing; with nothing to show, let the cells fall to their empty states.
        if (!cancelled) { setData((prev) => prev ?? EMPTY); setRefreshing(false); }
      });
    return () => { cancelled = true; };
  }, [workspaceSlug, range]);

  /*
   * Warm the other windows, once, while the picker's menu is open.
   *
   * `only=analytics` because the counts and the review queue in the cached bundle are already
   * right for every window: refetching them would be two Supabase round trips per prefetched
   * window, paid to replace data with itself. They are carried over from what is on screen so the
   * cache entry is a complete HomeSummary and a switch into it needs no second request.
   */
  const prefetchRanges = useCallback(() => {
    if (!workspaceSlug || !data) return;
    for (const r of HOME_RANGES) {
      if (asked.current.has(String(r)) || readLast(workspaceSlug, r)) continue;
      asked.current.add(String(r));
      fetch(`/api/home/summary?workspace=${encodeURIComponent(workspaceSlug)}&range=${r}&only=analytics`)
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`home analytics ${res.status}`))))
        .then((analytics: HomeAnalytics) => {
          writeLast(workspaceSlug, r, { ...analytics, sections: data.sections });
        })
        // A prefetch that fails costs nothing: the switch fetches it the ordinary way.
        .catch(() => { asked.current.delete(String(r)); });
    }
  }, [workspaceSlug, data]);

  return { data, range, setRange, refreshing, prefetchRanges };
}
