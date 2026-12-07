/**
 * Confirmed Google ranking updates, annotating the organic chart so traffic shifts line up against
 * rollouts. To add one, append it sorted by date with the rollout START date (where impact begins and
 * the marker sits), the completion date if known, a name and a type. Sources: the Google Search
 * Status dashboard and Search Engine Land's update history (ALGO_SOURCE_INDEX).
 */
export type AlgoUpdateType = 'core' | 'spam' | 'discover' | 'reviews' | 'other';

export interface AlgoUpdate {
  date: string;        // ISO yyyy-mm-dd — rollout start
  endDate?: string;    // ISO yyyy-mm-dd — rollout complete
  name: string;
  type: AlgoUpdateType;
  url?: string;        // source / announcement to read more
}

/** Canonical, continuously-updated index of Google ranking updates — used as the default source link. */
const ALGO_SOURCE_INDEX = 'https://searchengineland.com/library/platforms/google/google-algorithm-updates';
const SEL_2025_RECAP = 'https://searchengineland.com/google-algorithm-updates-2025-in-review-3-core-updates-and-1-spam-update-466450';

export const GOOGLE_ALGORITHM_UPDATES: AlgoUpdate[] = [
  { date: '2025-03-13', endDate: '2025-03-27', name: 'March 2025 Core Update', type: 'core', url: SEL_2025_RECAP },
  { date: '2025-06-30', endDate: '2025-07-17', name: 'June 2025 Core Update', type: 'core', url: SEL_2025_RECAP },
  { date: '2025-08-26', endDate: '2025-09-22', name: 'August 2025 Spam Update', type: 'spam', url: SEL_2025_RECAP },
  { date: '2025-12-11', endDate: '2025-12-29', name: 'December 2025 Core Update', type: 'core', url: 'https://www.seroundtable.com/google-december-2025-core-update-completed-40671.html' },
  { date: '2026-02-05', endDate: '2026-02-26', name: 'February 2026 Discover Core Update', type: 'discover', url: ALGO_SOURCE_INDEX },
  { date: '2026-03-24', endDate: '2026-03-25', name: 'March 2026 Spam Update', type: 'spam', url: ALGO_SOURCE_INDEX },
  { date: '2026-03-27', endDate: '2026-04-08', name: 'March 2026 Core Update', type: 'core', url: ALGO_SOURCE_INDEX },
  { date: '2026-05-21', name: 'May 2026 Core Update', type: 'core', url: ALGO_SOURCE_INDEX },
];

/** Line/marker color per update type. */
const ALGO_COLORS: Record<AlgoUpdateType, string> = {
  core: 'var(--foreground-secondary)',
  spam: 'var(--tone-red-solid)',
  discover: 'var(--tone-cyan-solid)',
  reviews: 'var(--tone-amber-solid)',
  other: 'var(--muted-foreground)',
};
export const algoColor = (t: AlgoUpdateType) => ALGO_COLORS[t] ?? ALGO_COLORS.other;
