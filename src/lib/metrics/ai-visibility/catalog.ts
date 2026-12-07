import { type PipeName } from '@/lib/tinybird/query';
import { type MetricInput } from '@/lib/insight';

/**
 * Every AI-visibility question the agent can ask, behind ONE tool.
 *
 * Deliberately not split into get_sentiment / get_citations / get_fanouts. Those would each need
 * their own row in the agent builder and the composer's Tools & Data panel, so a user would have to
 * know that "sentiment" is a separate thing to switch on before the agent could answer a question
 * about it. From the user's side there is one idea, AI visibility, and one switch. Choosing WHICH
 * slice to read is the agent's job, not a configuration step.
 *
 * `needsBrand` marks the pipes scoped to our own brand; the rest span every brand in range
 * (citations, fan-outs, mentions), which is exactly what competitor questions need.
 *
 * Every metric answers "compared with what?". Several pipes compute mentions_prev /
 * share_of_voice_prev / avg_rank_prev from the same scan, for free, when prev_date_from is passed:
 * `prev: true` marks those. The rest get their comparison from a widened window split in code
 * (`wideWindow`) or from a second query (`prevQuery`).
 */
export interface VisibilityMetric {
  /** The endpoint read, or '(composed)' for a view built from several reads in code. */
  pipe: PipeName | '(composed)';
  needsBrand: boolean;
  about: string;
  /** The pipe accepts prev_date_from / prev_date_to and emits `_prev` twins from the same scan. */
  prev?: boolean;
  /**
   * A time series with no `_prev` support: fetch the previous window AND the current one in a
   * single query spanning both, then split by bucket here. One round trip, identical filters.
   */
  wideWindow?: boolean;
  /** Run the same pipe a second time over the previous window and join on `key`. */
  prevQuery?: boolean;
  /** Identity column, used to join periods and to name what moved. */
  key?: string;
  /** Metrics totalled in code for the summary, and delta-ed per row. */
  metrics?: MetricInput[];
  /** Which metric decides the movers. */
  moverMetric?: string;
  moverLowerIsBetter?: boolean;
  /** `limit` sent to the pipe. Rows are aggregated here, so this can far exceed what the model sees. */
  limit?: number;
  /** Rows handed to the model. */
  maxRows?: number;
  /** Resolve the id column into a human label, so the model is not reasoning about UUIDs. */
  label?: { field: 'prompt_id' | 'topic_id' | 'brand_id'; as: string };
}

export const METRICS: Record<string, VisibilityMetric> = {
  // What changed (start here for any "why did X move" question)
  changes: {
    pipe: '(composed)',
    needsBrand: true,
    about: 'THE what-changed answer: prompts, competitors and cited domains that gained or lost vs the previous period',
  },

  // Where we stand
  overview: {
    pipe: 'brand_visibility', needsBrand: true, about: 'headline visibility for our brand',
    metrics: ['visibility', 'mentioned', 'total'], maxRows: 5,
  },
  timeseries: {
    pipe: 'sov_timeseries', needsBrand: true, about: 'share of voice over time, for trends and drops',
    wideWindow: true, key: 'bucket',
    metrics: ['brand_mentions', 'total_mentions', { field: 'share_of_voice', agg: 'avg', weightField: 'total_mentions' }],
    maxRows: 95,
  },
  leaderboard: {
    pipe: 'brand_leaderboard', needsBrand: false, about: 'us ranked against every competitor',
    prev: true, key: 'brand_name', limit: 100, maxRows: 25,
    metrics: [
      'mentions', 'executions_with_brand',
      { field: 'share_of_voice', agg: 'avg' },
      { field: 'avg_rank', agg: 'avg', lowerIsBetter: true },
      { field: 'avg_sentiment', agg: 'avg' },
    ],
    moverMetric: 'share_of_voice',
  },
  comparison_matrix: {
    pipe: 'comparison_matrix', needsBrand: false, about: 'every brand scored on every platform, as a grid',
    key: 'brand_name', metrics: ['mentions', 'executions_with_brand'], maxRows: 80,
  },

  rankings: {
    pipe: '(composed)', needsBrand: false,
    about: 'every tracked brand (us and competitors) ranked per topic, platform or prompt, now and before (set dimension)',
  },

  // Where the gaps are
  platforms: {
    pipe: 'platform_breakdown', needsBrand: true, about: 'visibility split by AI platform, to find model-specific gaps',
    prev: true, key: 'platform', maxRows: 20,
    metrics: [
      'mentions', 'executions_with_brand',
      { field: 'avg_rank', agg: 'avg', lowerIsBetter: true },
      { field: 'avg_sentiment', agg: 'avg' },
    ],
    moverMetric: 'mentions',
  },
  topics: {
    pipe: 'topic_breakdown', needsBrand: true, about: 'visibility split by topic, to find our weakest subjects',
    prev: true, key: 'topic_id', maxRows: 40, label: { field: 'topic_id', as: 'topic' },
    metrics: [
      'mentions', 'executions_with_brand',
      { field: 'avg_rank', agg: 'avg', lowerIsBetter: true },
      { field: 'avg_sentiment', agg: 'avg' },
    ],
    moverMetric: 'mentions',
  },
  prompts: {
    pipe: 'executions_by_prompt', needsBrand: false, about: 'which tracked prompts ran and how often',
    prev: true, key: 'prompt_id', maxRows: 50, label: { field: 'prompt_id', as: 'prompt' },
    metrics: ['total_executions'], moverMetric: 'total_executions',
  },

  // Who gets cited, and why
  citations: {
    pipe: 'citations_in_range', needsBrand: false, about: 'the raw list of sources cited in range',
    // The pipe defaults to LIMIT 20000. Nothing useful happens to twenty thousand citation rows on
    // their way to a language model, so read a bounded slice, roll it up here, and show a page of it.
    limit: 1000, maxRows: 30, key: 'url',
  },
  cited_domains: {
    pipe: 'citations_by_domain', needsBrand: false, about: 'which domains AI answers cite most, and which are rising or falling',
    // No `_prev` twins on this pipe, so the previous window is a second query. Worth the extra call:
    // "who started getting cited instead of us" is one of the two or three questions that matter.
    prevQuery: true, key: 'source_domain', limit: 2000, maxRows: 30,
    metrics: ['total_citations', 'unique_executions'], moverMetric: 'total_citations',
  },
  cited_pages: {
    pipe: 'top_cited_urls', needsBrand: false, about: 'the exact pages cited most often',
    key: 'url', limit: 100, maxRows: 40, metrics: ['citations', 'executions'],
  },
  our_sources: {
    pipe: 'top_sources', needsBrand: true, about: 'citations of OUR OWN site: which of our domains/pages AI answers cite',
    key: 'source_domain', limit: 100, maxRows: 40, metrics: ['citations', 'executions'],
  },
  citation_types: {
    pipe: 'citations_source_types', needsBrand: false, about: 'what KIND of source wins (docs, forums, listicles, news)',
    key: 'source_type', metrics: ['count'], maxRows: 25,
  },
  citation_trend: {
    pipe: 'citations_timeseries', needsBrand: true, about: 'our citation count over time',
    wideWindow: true, key: 'bucket', metrics: ['citations', 'executions'], maxRows: 95,
  },

  // How we are described
  // Sentiment is one score: each mention of a brand is positive (100), neutral (50) or negative (0),
  // averaged. One mention row per brand per answer, so for a single brand `answers` is also the mention count.
  sentiment: {
    pipe: 'sentiment_summary', needsBrand: true,
    about: 'our sentiment score (0-100, 50 = neutral) and how our mentions split positive / neutral / negative',
    metrics: ['answers', 'positive', 'neutral', 'negative', { field: 'avg_sentiment', agg: 'avg', weightField: 'answers' }],
    maxRows: 1,
  },
  sentiment_trend: {
    pipe: 'sentiment_timeseries', needsBrand: true, about: 'our sentiment score and split over time',
    wideWindow: true, key: 'date',
    metrics: ['answers', 'positive', 'negative', { field: 'avg_sentiment', agg: 'avg', weightField: 'answers' }],
    maxRows: 95,
  },
  sentiment_vs_rivals: {
    pipe: 'sentiment_brand_breakdown', needsBrand: false, about: 'sentiment score for us AND every competitor, side by side',
    prevQuery: true, key: 'brand_id', limit: 60, maxRows: 30, label: { field: 'brand_id', as: 'brand' },
    metrics: ['answers', 'positive', 'negative', { field: 'avg_sentiment', agg: 'avg', weightField: 'answers' }],
    moverMetric: 'avg_sentiment',
  },

  // What AI says about the brand when asked about it directly (weekly perception prompts)
  perception_attributes: {
    pipe: '(composed)', needsBrand: true,
    about: 'the qualities AI ascribes to us (good and bad) and, per buying criterion, which brand AI names first',
  },
  perception_objections: {
    pipe: '(composed)', needsBrand: true,
    about: 'the reasons AI gives buyers NOT to pick us, scored, each marked false / true / not covered by our Brand Brain facts',
  },
  fact_check: {
    pipe: '(composed)', needsBrand: true,
    about: 'accuracy of what AI claims about us against our Brand Brain facts, with the contradicted claims and the facts they break',
  },

  // What people actually ask
  mentions: {
    pipe: 'mentions_in_range', needsBrand: false, about: 'brand mentions inside AI answers, with context',
    // Same LIMIT 20000 default as citations, same treatment: bounded read, rolled up here.
    limit: 1000, maxRows: 30, key: 'brand_name',
  },
  fanouts: {
    pipe: 'fanouts_top', needsBrand: false, about: 'the sub-queries engines expand a prompt into',
    key: 'query_normalized', limit: 100, maxRows: 40, metrics: ['occurrences', 'executions'],
  },
};

export type MetricKey = keyof typeof METRICS;

/** Raw event lists (one row per citation or mention), as opposed to ranked breakdowns. */
export const RAW_METRICS = new Set(['citations', 'mentions']);
/** The most breakdown rows one call may read. */
export const MAX_BREAKDOWN_ROWS = 500;
export const METRIC_KEYS = Object.keys(METRICS) as [string, ...string[]];

/**
 * One line per metric, so the model picks by MEANING rather than guessing from the name.
 *
 * Twenty metrics is a lot to put in one description, but the alternative is worse: twenty tools
 * would each need a row in the agent builder, and the user would have to know which to switch on
 * before asking a question. The description is read once per turn; a wrong toggle is forever.
 */
