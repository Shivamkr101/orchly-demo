/**
 * "This workspace's Brand Brain changed", for code that caches what it read from it.
 *
 * Listeners subscribe when their own module loads, so Brand Brain never imports its readers. In a
 * process that never loaded a reader there is nothing cached and nothing to notify.
 */
type Listener = (workspaceId: string) => void;

const listeners = new Set<Listener>();

export function onBrainChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function brainChanged(workspaceId: string): void {
  for (const listener of listeners) listener(workspaceId);
}
