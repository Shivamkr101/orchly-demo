/**
 * A small in-process cache with per-entry expiry and a per-instance size bound (oldest goes first),
 * for facts expensive to look up (~300ms per Supabase round trip from Vercel) and cheap to be briefly
 * stale about: an API key, a workspace's organization, a plan. `undefined` means "not cached"; `null`
 * is a cacheable answer ("no such key").
 */
export class TtlCache<V> {
  private map = new Map<string, { v: V; exp: number }>();
  constructor(private max: number) {}

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.exp <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.v;
  }

  set(key: string, v: V, ttlMs: number): void {
    if (ttlMs <= 0) return;
    if (this.map.has(key)) this.map.delete(key);
    else if (this.map.size >= this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { v, exp: Date.now() + ttlMs });
  }

  delete(key: string): void {
    this.map.delete(key);
  }
}
