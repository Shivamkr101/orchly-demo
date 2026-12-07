/**
 * The Prompts table's per-prompt metrics: prompt_metrics.pipe rows regrouped by prompt (cached whole,
 * so plain objects), and the enrichment of one prompt row with them.
 */

/** One prompt_metrics.pipe row; which columns are set depends on its section. */
type PipeRow = Record<string, unknown>;

interface PromptMetricRow {
  exec?: PipeRow;
  brand?: PipeRow;
  sent?: PipeRow;
  fanout?: PipeRow;
}

/** The prompt row fields enrichPrompt reads; every other field passes through. */
export interface PromptForMetrics {
  id: string;
  topic_id?: string | null;
  next_run_at?: string | null;
  enabled?: boolean | null;
}

export interface PromptMetrics {
  byPrompt: Record<string, PromptMetricRow>;
  /** Topic-level sentiment (0-100, rounded) by topic id. */
  topicSentiment: Record<string, number>;
}

export function splitPromptMetrics(rows: ReadonlyArray<PipeRow>): PromptMetrics {
  const byPrompt: Record<string, PromptMetricRow> = {};
  const topicSentiment: Record<string, number> = {};
  for (const r of rows) {
    const k = String(r.k);
    if (r.section === 'topic') {
      if (k) topicSentiment[k] = Math.round(Number(r.avg_score) || 0);
      continue;
    }
    const slot = (byPrompt[k] ??= {});
    if (r.section === 'exec' || r.section === 'brand' || r.section === 'sent' || r.section === 'fanout') slot[r.section] = r;
  }
  return { byPrompt, topicSentiment };
}

const n = (v: unknown) => Number(v) || 0;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function enrichPrompt<P extends PromptForMetrics>(prompt: P, metrics: PromptMetrics) {
  const row = metrics.byPrompt[prompt.id] ?? {};
  const executionCount = n(row.exec?.total_executions);
  const m = row.brand;

  // Parallel arrays from the pipe, zipped back into the shape the UI expects.
  const names = list(m?.brand_names).map(String);
  const appearancesOf = list(m?.brand_appearances);
  const domains = list(m?.brand_domains);
  const isPrimary = list(m?.brand_is_primary);
  const topBrands = names.map((name, i) => {
    const appearances = n(appearancesOf[i]);
    return {
      name,
      domain: (domains[i] as string | undefined) || null,
      appearances,
      avg_rank: null,
      is_primary: Number(isPrimary[i]) === 1,
      mention_rate: executionCount > 0 ? Math.round((appearances / executionCount) * 100) : 0,
    };
  });

  const primaryAppearances = n(m?.own_appearances);
  // Share of voice within this prompt: the brand's mentions over every brand's mentions here.
  const allMentions = n(m?.all_mentions);
  const targetMentions = n(m?.own_mentions);
  const shareOfVoice = allMentions > 0 ? Math.round((targetMentions / allMentions) * 1000) / 10 : 0;

  // Previous window, from the same rows' `_prev` columns.
  const prevExecs = n(row.exec?.total_executions_prev);
  const prevAllMentions = n(m?.all_mentions_prev);
  const prevTargetMentions = n(m?.own_mentions_prev);
  const prevAppearances = n(m?.own_appearances_prev);

  // Null, not zero, when no platform in view reports its searches: "0%" would claim the models never
  // searched, when the truth is we cannot see whether they did.
  const reportingExecs = n(row.exec?.reporting_executions);
  const fanoutExecs = n(row.fanout?.times_shown);
  const webSearchRate = reportingExecs > 0 ? Math.round((fanoutExecs / reportingExecs) * 1000) / 10 : null;

  const sentimentNow = row.sent ? Math.round(n(row.sent.avg_score)) : null;
  const prevSentiment = row.sent && row.sent.avg_score_prev != null ? Math.round(Number(row.sent.avg_score_prev)) : null;

  /*
   * Change chips are POINT differences, not percent-of-percent: 20% -> 30% is "+10 pts". Null when
   * there is nothing to compare against, so a first period shows no chip.
   */
  const prevVisibility = prevExecs > 0 ? Math.round((prevAppearances / prevExecs) * 100) : null;
  const prevSov = prevAllMentions > 0 ? Math.round((prevTargetMentions / prevAllMentions) * 1000) / 10 : null;
  const prevReportingExecs = n(row.exec?.reporting_executions_prev);
  const prevFanoutExecs = n(row.fanout?.times_shown_prev);
  const prevWebSearchRate = prevReportingExecs > 0 ? Math.round((prevFanoutExecs / prevReportingExecs) * 1000) / 10 : null;
  const prevRank = m?.avg_rank_prev != null ? Number(m.avg_rank_prev) : null;

  const visibilityNow = executionCount > 0 ? Math.round((primaryAppearances / executionCount) * 100) : 0;
  const rankNow = m?.avg_rank != null ? Number(m.avg_rank) : null;
  const pointChange = (now: number | null, before: number | null) =>
    now == null || before == null ? null : Math.round((now - before) * 10) / 10;

  return {
    ...prompt,
    execution_count: executionCount,
    primary_brand_mentions: primaryAppearances,
    mention_rate: visibilityNow,
    visibility_score: visibilityNow,
    avg_rank: rankNow,
    avg_sentiment: sentimentNow,
    topic_sentiment: prompt.topic_id ? (metrics.topicSentiment[prompt.topic_id] ?? null) : null,
    top_brands: topBrands,
    share_of_voice: shareOfVoice,
    own_brand_mentions: targetMentions,
    all_brand_mentions: allMentions,
    prev_own_brand_mentions: prevTargetMentions,
    prev_all_brand_mentions: prevAllMentions,
    prev_brand_mentions: prevAppearances,
    prev_executions: prevExecs,
    changes: {
      visibility: pointChange(visibilityNow, prevVisibility),
      sentiment: pointChange(sentimentNow, prevSentiment),
      avg_rank: pointChange(rankNow, prevRank),
      share_of_voice: pointChange(shareOfVoice, prevSov),
      web_search_rate: pointChange(webSearchRate, prevWebSearchRate),
    },
    web_search_rate: webSearchRate,
    fanout_executions: fanoutExecs,
    reporting_executions: reportingExecs,
    prev_fanout_executions: prevFanoutExecs,
    prev_reporting_executions: prevReportingExecs,
    has_citations: false,
    next_run_at: prompt.next_run_at || null,
    enabled: prompt.enabled !== undefined ? prompt.enabled : true,
  };
}
