/** The Query Fanouts header cards and trend, assembled from fanouts_overview.pipe rows. */

/** A fanouts_overview row: `section` says which part it is; numbers may arrive as strings. */
export interface FanoutOverviewRow {
  section: string;
  k?: unknown;
  platforms?: Array<string | null>;
  [column: string]: unknown;
}

const num = (v: unknown) => (v == null ? 0 : Number(v));

/** Pure: fanouts_overview rows in the summary route's response shape. */
export function assembleFanoutSummary(rows: FanoutOverviewRow[]) {
  const s: Partial<FanoutOverviewRow> = rows.find((r) => r.section === 'summary') || {};
  /*
   * Denominator for the search rate: answers on the platforms that actually report fan-outs. Only
   * Perplexity and ChatGPT expose their search queries today; counting every Claude, Gemini and AI
   * Overview answer against them would make the rate a measure of platform mix.
   */
  const fanoutPlatforms = (s.platforms || []).filter((p): p is string => !!p);
  const uniqueQueries = num(s.unique_queries);
  const occurrences = num(s.occurrences);
  const executions = num(s.executions);
  const totalExecutions = fanoutPlatforms.length ? num(s.total_executions) : 0;
  const prevTotalExecutions = fanoutPlatforms.length ? num(s.total_executions_prev) : 0;

  const rate = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
  // Percent change, or null when there is no previous period to compare against.
  const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);

  // Null, not zero, when no platform in view reports fan-outs: we cannot see whether models searched.
  const searchRate = fanoutPlatforms.length ? rate(executions, totalExecutions) : null;
  const prevSearchRate = fanoutPlatforms.length ? rate(num(s.executions_prev), prevTotalExecutions) : null;

  const series = rows
    .filter((r) => r.section === 'series')
    .map((r) => {
      const bucketExecs = num(r.executions);
      const bucketTotal = fanoutPlatforms.length ? num(r.total_executions) : 0;
      return {
        date: String(r.k).slice(0, 10),
        unique_queries: num(r.unique_queries),
        occurrences: num(r.occurrences),
        executions: bucketExecs,
        total_executions: bucketTotal,
        search_rate: fanoutPlatforms.length ? rate(bucketExecs, bucketTotal) : null,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    unique_queries: uniqueQueries,
    occurrences,
    executions,
    total_executions: totalExecutions,
    // Share of answers that ran a live web search at all.
    search_rate: searchRate,
    // Which platforms the rate is measured over, so the UI can name them.
    search_rate_platforms: fanoutPlatforms,
    changes: {
      unique_queries: change(uniqueQueries, num(s.unique_queries_prev)),
      occurrences: change(occurrences, num(s.occurrences_prev)),
      search_rate: searchRate != null && prevSearchRate != null ? change(searchRate, prevSearchRate) : null,
    },
    series,
  };
}
