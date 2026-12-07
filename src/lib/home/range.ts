/**
 * The windows Home offers, and the one it opens on. Its own import-free module because both the
 * server loaders and the client picker need it, and summary.ts reaches `next/headers`, which would
 * drag the server module into the browser bundle. Three options on purpose: readable at a glance, and
 * each one is a cache key on the server and in the tab.
 */
export const HOME_RANGES = [7, 30, 90] as const;
export type HomeRange = (typeof HOME_RANGES)[number];
export const DEFAULT_HOME_RANGE: HomeRange = 30;

/** Whatever arrived on the query string, reduced to a window we actually serve. */
export const toHomeRange = (v: unknown): HomeRange =>
  (HOME_RANGES as readonly number[]).includes(Number(v)) ? (Number(v) as HomeRange) : DEFAULT_HOME_RANGE;
