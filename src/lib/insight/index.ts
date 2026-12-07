/**
 * The insight layer: the shared answer to "compared with what?".
 *
 * Read tools import from here, never from the individual files, so the comparison window, the
 * delta arithmetic and the response envelope stay one decision rather than twenty.
 */
export { resolvePeriod, pipeDateParams, type Period } from './period';
export {
  withDeltas,
  topMovers,
  summarizeVs,
  diffRows,
  num,
  type Row,
  type MetricInput,
} from './compare';
export { shapeForModel } from './shape';
