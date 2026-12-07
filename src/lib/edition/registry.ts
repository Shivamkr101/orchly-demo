/**
 * A list that paid features (ee/) add to and community code reads, so community code never imports
 * ee/. Paid features register from ee/server.ts and ee/client.ts, which the entry points load through
 * the @edition alias (an empty stub when ee/ is absent).
 *
 * Registering the same item twice is a no-op, so a module evaluated again (hot reload) is harmless.
 */
export interface Registry<T> {
  register(...items: T[]): void;
  list(): readonly T[];
  /** Changes whenever an item is added, so derived data can be cached until then. */
  version(): number;
}

export function createRegistry<T>(): Registry<T> {
  const items = new Set<T>();
  let version = 0;
  return {
    register: (...added) => {
      for (const item of added) {
        if (items.has(item)) continue;
        items.add(item);
        version++;
      }
    },
    list: () => [...items],
    version: () => version,
  };
}
