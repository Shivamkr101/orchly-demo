/**
 * In-process, promise-deduped TTL cache for expensive per-workspace loaders (brand/merchant resolvers).
 * Inngest runs a workspace's prompts in bursts, so without it every execution reloads the same alias
 * tables. Staleness is safe: a brand created elsewhere within the window falls through to resolve()'s
 * idempotent upsert, so it never duplicates rows. Keyed by workspaceId, bounded by `max`.
 */
export function createTtlInstanceCache<T>(ttlMs: number, max = 200) {
  const cache = new Map<string, { p: Promise<T>; at: number }>();

  function get(key: string, factory: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.at < ttlMs) return hit.p;

    const entry = { at: now, p: factory() };
    // On failure, evict so the next call retries instead of serving a cached rejection.
    entry.p.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
    cache.set(key, entry);

    if (cache.size > max) {
      for (const [k, v] of cache) if (now - v.at >= ttlMs) cache.delete(k);
      while (cache.size > max) { const oldest = cache.keys().next().value; if (!oldest) break; cache.delete(oldest); }
    }
    return entry.p;
  }

  /** Drop one key, after what it was loaded from has changed. */
  const forget = (key: string): void => {
    cache.delete(key);
  };

  return Object.assign(get, { forget });
}
