// Saved results over REST: the same operations the get_results tool runs (lib/ops/results.ts).
// A result belongs to the API key (or signed-in person) whose read saved it.
import { opEndpoint } from '../adapters';
import { exportResultOp, listResultsOp, queryResultOp, readResultOp } from '@/lib/ops/results';

const TAG = 'Saved results';
// Results hold what analytics reads returned, so reading them needs what reading those needed.
const SCOPE = 'analytics:read' as const;

export const resultEndpoints = [
  opEndpoint(listResultsOp, { id: 'listResults', method: 'GET', path: '/results', tag: TAG, scope: SCOPE, summary: 'Your live saved results, newest first' }),
  opEndpoint(readResultOp, {
    id: 'getResult', method: 'GET', path: '/results/{id}', tag: TAG, scope: SCOPE,
    summary: 'A page of one saved result (offset and limit), optionally sorted or narrowed to some columns',
  }),
  opEndpoint(exportResultOp, { id: 'exportResult', method: 'GET', path: '/results/{id}/export', tag: TAG, scope: SCOPE, summary: 'A CSV, JSON Lines or Parquet download link for a whole result, valid 6 hours' }),
  opEndpoint(queryResultOp, { id: 'queryResults', method: 'POST', path: '/results/query', tag: TAG, scope: SCOPE, kind: 'read', summary: 'One DuckDB SELECT over your saved results; the output is saved as a new result' }),
];
