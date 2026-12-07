// Paths from the first version of the API that moved.
// Each answers 410 Gone with where it went, so a script written against the old paths fails with
// instructions instead of a bare 404. Matched before the endpoint table.
export const GONE: Array<{ method?: string; path: RegExp; successor: string; note?: string }> = [
  { path: /^\/validate$/, successor: 'GET /v1/me' },
  { path: /^\/models$/, successor: 'GET /v1/platforms' },
  { path: /^\/brands(\/[^/]+)?$/, successor: '/v1/competitors', note: 'Competitors are managed at /v1/competitors; your own brand is in /v1/brand-brain.' },
  { path: /^\/visibility\/kpis$/, successor: 'GET /v1/ai-visibility/overview' },
  { path: /^\/visibility\/timeseries$/, successor: 'GET /v1/ai-visibility/timeseries' },
  { path: /^\/visibility\/leaderboard$/, successor: 'GET /v1/ai-visibility/leaderboard' },
  { path: /^\/visibility\/comparison$/, successor: 'GET /v1/ai-visibility/comparison_matrix or GET /v1/ai-visibility/rankings' },
  { path: /^\/visibility\/breakdowns$/, successor: 'GET /v1/ai-visibility/platforms or /v1/ai-visibility/topics' },
  { path: /^\/mentions$/, successor: 'GET /v1/ai-visibility/mentions' },
  { path: /^\/executions$/, successor: 'GET /v1/responses' },
  { path: /^\/citations$/, successor: 'GET /v1/ai-visibility/citations (also cited_domains, cited_pages, citation_trend)' },
  { path: /^\/sentiment$/, successor: 'GET /v1/ai-visibility/sentiment (also sentiment_trend)' },
  { path: /^\/fanouts$/, successor: 'GET /v1/ai-visibility/fanouts' },
  { path: /^\/shopping\/(visibility|merchants)$/, successor: 'GET /v1/shopping/overview' },
  { path: /^\/ai-traffic\/breakdowns$/, successor: 'GET /v1/ai-traffic/breakdown?dimension=...' },
  { path: /^\/organic\/gsc(\/.*)?$/, successor: 'GET /v1/search-console/{metric}' },
  { path: /^\/organic\/ga4(\/.*)?$/, successor: 'GET /v1/google-analytics/{metric}' },
  { path: /^\/ranks\/keywords\/bulk$/, successor: 'POST /v1/keywords' },
  { path: /^\/ranks\/keywords\/[^/]+\/history$/, successor: 'GET /v1/keywords/{id}/history' },
  { path: /^\/ranks\/keywords(\/[^/]+)?$/, successor: '/v1/keywords' },
  { path: /^\/prompts\/bulk$/, successor: 'POST /v1/prompts (takes up to 100 prompts)' },
  { path: /^\/prompts\/(activate|deactivate)$/, successor: 'PATCH /v1/prompts with { ids, enabled }' },
  { path: /^\/prompts\/discover$/, successor: 'POST /v1/prompts/research' },
  { path: /^\/recommendations$/, successor: 'GET /v1/board' },
  { path: /^\/tasks\/[^/]+\/run$/, successor: 'POST /v1/board/run' },
  { path: /^\/tasks(\/[^/]+)?$/, successor: '/v1/board', note: 'The Content Agent board replaced tasks: GET /v1/board, POST /v1/board/items.' },
  { path: /^\/runs\/[^/]+\/approve$/, successor: 'POST /v1/runs/{id}/decision' },
];

export function goneFor(method: string, path: string) {
  return GONE.find((g) => (!g.method || g.method === method) && g.path.test(path)) ?? null;
}
