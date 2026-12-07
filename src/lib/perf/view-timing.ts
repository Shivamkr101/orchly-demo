/**
 * Client-side "how fast did this view paint" telemetry, sent to PostHog as `view_timing`. At most one
 * event per view per page load, so bouncing between tabs does not flood the project. A no-op on the
 * server and without a PostHog key.
 */
import posthog from 'posthog-js';

export type ViewTimingSource = 'persisted' | 'memory' | 'network';

const reported = new Set<string>();

/**
 * `source` is where the first painted data came from: 'persisted' (sessionStorage restore), 'memory'
 * (React Query cache from earlier this page load) or 'network'. `ms` runs from the view's mount (or
 * navigation start) to first data paint; the caller measures it.
 */
export function reportViewTiming(e: { view: string; source: ViewTimingSource; ms: number }): void {
  if (typeof window === 'undefined' || reported.has(e.view)) return;
  try {
    // posthog.__loaded is false until initPostHog ran with a key; capture would be ignored then.
    // Only a sent event counts as reported, so a view that paints before PostHog is ready can
    // still report on a later paint instead of being lost for the whole page load.
    if (!(posthog as unknown as { __loaded?: boolean }).__loaded) return;
    posthog.capture('view_timing', { view: e.view, source: e.source, ms: Math.round(e.ms) });
    reported.add(e.view);
  } catch {
    /* telemetry must never break a view */
  }
}
