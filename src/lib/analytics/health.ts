/** Liveness of the analytics store for the health route, named after the backend in use. */
import { analytics } from './query';

export function analyticsCheck(timeoutMs: number): { name: string; run: () => Promise<void> } {
  const store = analytics();
  return { name: store.backend, run: () => store.ping(timeoutMs) };
}
