/**
 * Sleeps (seconds) before each look at a queued Bright Data snapshot. Each look and sleep is its own
 * Inngest step, and a sleeping run holds no concurrency slot, so the cost is invocations: looks start
 * quick, then back off. The total is not bound by one Vercel invocation's 800s, which matters because
 * Perplexity's successful scrapes have reached a p90 of 733s.
 */
export const SNAPSHOT_MAX_WAIT_S = 20 * 60;

/** Quick early looks for the common case, then once a minute. */
const RAMP_S = [20, 20, 30, 30, 45];
const STEADY_S = 60;

export function snapshotPollDelays(totalS: number = SNAPSHOT_MAX_WAIT_S): number[] {
  const out: number[] = [];
  let waited = 0;
  for (const d of RAMP_S) {
    if (waited + d > totalS) return out;
    out.push(d);
    waited += d;
  }
  while (waited + STEADY_S <= totalS) {
    out.push(STEADY_S);
    waited += STEADY_S;
  }
  return out;
}
