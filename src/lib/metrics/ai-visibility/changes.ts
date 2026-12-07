import { queryPipe } from '@/lib/tinybird/query';
import { diffRows, pipeDateParams, shapeForModel, topMovers, withDeltas, type MetricInput, type Period, type Row } from '@/lib/insight';
import { clip, resolveLabels } from './labels';

/** What changed between two periods: the brand's totals with deltas, and the prompts and rows that moved. */

/** The whole-period figures every response carries, and which way is good for each. */
const TOTAL_METRICS: MetricInput[] = [
  'runs', 'runs_mentioning_us', { field: 'visibility_pct', agg: 'avg' },
  'our_mentions', 'all_brand_mentions', { field: 'share_of_voice_pct', agg: 'avg' }, 'brands_mentioned',
  { field: 'our_avg_rank', agg: 'avg', lowerIsBetter: true }, { field: 'our_avg_sentiment', agg: 'avg' },
  'citations', 'runs_with_citation', 'cited_domains', 'our_domain_citations',
];

/**
 * The period's true totals, computed by the database over every row in the window.
 *
 * Every response carries these, whatever breakdown it also returns. Adding up the breakdown's rows
 * would be wrong twice over: a breakdown is often a top-N list (100 of 3,435 brands gives 82,712
 * mentions against a true 95,879), and some columns cannot be added at all (one AI answer cites many domains, so summing
 * "answers" per domain counts the same answer many times; averaging every brand's share of voice
 * gives a number that describes nobody). The database merges its own aggregate states instead, so
 * these match the dashboard exactly.
 */
export async function periodTotals(
  workspaceId: string,
  brandId: string | null,
  period: Period,
  filters: { platform?: string; topic_id?: string },
): Promise<Row | null> {
  if (!brandId) return null;
  const [row] = await queryPipe<Row>('ai_visibility_totals', {
    workspace_id: workspaceId,
    brand_id: brandId,
    ...pipeDateParams(period),
    ...(filters.platform ? { platform: filters.platform } : {}),
    ...(filters.topic_id ? { topic_id: filters.topic_id } : {}),
  });
  if (!row) return null;
  const [withChange] = withDeltas([row], { metrics: TOTAL_METRICS });
  return {
    ...withChange,
    scope: 'the whole period, every run and every brand (not a total of the rows below)',
    lower_is_better: ['our_avg_rank'],
  };
}

/**
 * "What changed", assembled in code from three pipes that already know the answer separately.
 *
 * This is the tool call for every "why did my visibility drop" question. On its own each existing
 * metric makes the model do the comparison: read the leaderboard, remember it, read it again for
 * last month, subtract. Here the subtraction is done, the movers are ranked, and the domains that
 * simply vanished (invisible to any query driven by this period's rows) are surfaced explicitly.
 */
export async function buildChanges(
  workspaceId: string,
  brandId: string,
  period: Period,
  filters: { platform?: string; topic_id?: string },
) {
  const dates = pipeDateParams(period);
  const base: Record<string, string | number> = { workspace_id: workspaceId, ...dates };
  if (filters.platform) base.platform = filters.platform;

  const scoped = { ...base, ...(filters.topic_id ? { topic_id: filters.topic_id } : {}) };

  const [totals, leaderboard, promptRows, domainsNow, domainsPrev] = await Promise.all([
    periodTotals(workspaceId, brandId, period, filters),
    queryPipe<Row>('brand_leaderboard', { ...scoped, limit: 100 }),
    // prompt_table_metrics has no topic_id param, so a topic filter cannot apply to this block.
    queryPipe<Row>('prompt_table_metrics', { ...base, brand_id: brandId, brand_limit: 3 }),
    queryPipe<Row>('citations_by_domain', {
      workspace_id: workspaceId, date_from: period.from, date_to: period.to, limit: 2000,
      ...(filters.platform ? { platform: filters.platform } : {}),
      ...(filters.topic_id ? { topic_id: filters.topic_id } : {}),
    }),
    queryPipe<Row>('citations_by_domain', {
      workspace_id: workspaceId, date_from: period.prevFrom, date_to: period.prevTo, limit: 2000,
      ...(filters.platform ? { platform: filters.platform } : {}),
      ...(filters.topic_id ? { topic_id: filters.topic_id } : {}),
    }),
  ]);

  // Us, headline
  const brandMetrics: MetricInput[] = [
    'mentions', 'executions_with_brand',
    { field: 'share_of_voice', agg: 'avg' },
    { field: 'avg_rank', agg: 'avg', lowerIsBetter: true },
    { field: 'avg_sentiment', agg: 'avg' },
  ];
  const board = withDeltas(leaderboard, { key: 'brand_name', metrics: brandMetrics });
  const us = board.find((r) => Number(r.is_own_brand) === 1) ?? null;

  /*
   * Competitors, by share of voice taken.
   *
   * Projected down to the five columns that answer the question. The leaderboard row carries a
   * dozen more, and this payload already competes for the tool-output budget with two other mover
   * sets; a wide row here buys nothing and costs a domain that would have been shown.
   */
  const rivals = board
    .filter((r) => Number(r.is_own_brand) !== 1)
    .map((r) => ({
      brand: r.brand_name,
      share_of_voice: r.share_of_voice, share_of_voice_prev: r.share_of_voice_prev,
      share_of_voice_change: r.share_of_voice_change,
      mentions: r.mentions, mentions_change: r.mentions_change,
      avg_rank: r.avg_rank, avg_rank_change: r.avg_rank_change,
    }));
  const competitors = topMovers(rivals, { key: 'brand', metric: 'share_of_voice', limit: 5 });

  // Prompts, by whether the brand still shows up in the answer
  const promptMetrics: MetricInput[] = [
    'own_appearances', 'own_mentions',
    { field: 'avg_rank', agg: 'avg', lowerIsBetter: true },
  ];
  const prompts = withDeltas(promptRows, { key: 'prompt_id', metrics: promptMetrics });
  const promptLabels = await resolveLabels(workspaceId, 'prompt_id', prompts.map((r) => String(r.prompt_id ?? '')));
  const labelled = prompts.map((r) => ({
    prompt: clip(promptLabels.get(String(r.prompt_id ?? '')) ?? null, 160),
    prompt_id: r.prompt_id,
    appearances: r.own_appearances, appearances_prev: r.own_appearances_prev,
    appearances_change: r.own_appearances_change, appearances_pct: r.own_appearances_pct,
    mentions: r.own_mentions, mentions_prev: r.own_mentions_prev, mentions_change: r.own_mentions_change,
    avg_rank: r.avg_rank, avg_rank_prev: r.avg_rank_prev, avg_rank_change: r.avg_rank_change,
    executions: r.all_mentions, executions_prev: r.all_mentions_prev,
    // Who IS in this answer now. On a prompt we lost, this is the whole point: the brands that
    // took the slot are the reason, and the model would otherwise need a second call to find them.
    top_brands: Array.isArray(r.brand_names) ? r.brand_names : null,
  }));
  const promptMovers = topMovers(labelled, { key: 'prompt', metric: 'appearances', limit: 5 });

  // Cited domains, including the ones that stopped appearing entirely
  const domains = diffRows(domainsNow, domainsPrev, {
    key: 'source_domain',
    metrics: ['total_citations', 'unique_executions'],
    limit: 5,
  });
  // Same projection reasoning: the pipe row carries platforms, source_type and avg_position, none
  // of which say anything about the movement this block exists to report.
  const slimDomain = (r: Row): Row => ({
    domain: r.source_domain,
    citations: r.total_citations, citations_prev: r.total_citations_prev,
    citations_change: r.total_citations_change, citations_pct: r.total_citations_pct,
    is_own_domain: r.is_own_domain ?? null,
  });
  const domainMovers = topMovers(domains.rows.map(slimDomain), { key: 'domain', metric: 'citations', limit: 5 });

  const ordered = [...labelled].sort(
    (a, b) => Math.abs(Number(b.appearances_change ?? 0)) - Math.abs(Number(a.appearances_change ?? 0)),
  );

  return shapeForModel(
    {
      rows: ordered,
      summary: {
        // The whole period from the database; the leaderboard's own row only if that read failed.
        ...(totals ?? {
          our_mentions: us?.mentions ?? null,
          our_mentions_change: us?.mentions_change ?? null,
          share_of_voice_pct: us?.share_of_voice ?? null,
          share_of_voice_pct_change: us?.share_of_voice_change ?? null,
          our_avg_rank: us?.avg_rank ?? null,
          our_avg_rank_change: us?.avg_rank_change ?? null,
          our_avg_sentiment: us?.avg_sentiment ?? null,
          our_avg_sentiment_change: us?.avg_sentiment_change ?? null,
        }),
        prompts_tracked: labelled.length,
        prompts_lost_ground: labelled.filter((r) => Number(r.appearances_change ?? 0) < 0).length,
        prompts_gained_ground: labelled.filter((r) => Number(r.appearances_change ?? 0) > 0).length,
        lower_is_better: ['our_avg_rank', 'avg_rank'],
      },
      movers: promptMovers,
      meta: {
        metric: 'changes',
        period: { from: period.from, to: period.to, compared_with: `${period.prevFrom} to ${period.prevTo}`, days: period.days },
        brand_id: brandId,
        competitors,
        cited_domains: {
          gained: domainMovers.gained,
          lost: domainMovers.lost,
          appeared: domains.appeared.map(slimDomain),
          disappeared: domains.disappeared.map(slimDomain),
        },
      },
      note:
        'Every _change and _pct here is already computed against the immediately preceding window of the same length. ' +
        'Quote them; do not recompute. avg_rank falls when we improve. `rows` and `movers` are prompt-level; ' +
        '`competitors` is share-of-voice movement; `cited_domains.disappeared` are domains cited last period and not this one.',
    },
    { maxRows: 20 },
  );
}
