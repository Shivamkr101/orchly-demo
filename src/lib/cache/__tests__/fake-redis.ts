/**
 * In-memory stand-in for the @upstash/redis client: only the commands the cache and workspace
 * context use. Values are stored as given (Upstash serialises JSON for us). `calls` records each
 * command name so tests can count round trips.
 */
export function fakeRedis() {
  const kv = new Map<string, unknown>();
  const calls: string[] = [];
  const api = {
    kv,
    calls,
    async get(k: string) { calls.push('get'); return kv.has(k) ? kv.get(k) : null; },
    async mget(...ks: string[]) { calls.push('mget'); return ks.map((k) => (kv.has(k) ? kv.get(k) : null)); },
    async set(k: string, v: unknown, opts?: { nx?: boolean }) {
      calls.push('set');
      if (opts?.nx && kv.has(k)) return null;
      kv.set(k, v);
      return 'OK';
    },
    async del(...ks: string[]) { calls.push('del'); ks.forEach((k) => kv.delete(k)); return ks.length; },
    async incr(k: string) { calls.push('incr'); const n = Number(kv.get(k) ?? 0) + 1; kv.set(k, n); return n; },
    async incrby(k: string, by: number) { calls.push('incrby'); const n = Number(kv.get(k) ?? 0) + by; kv.set(k, n); return n; },
    async exists(...ks: string[]) { calls.push('exists'); return ks.filter((k) => kv.has(k)).length; },
    async expire() { calls.push('expire'); return 1; },
    async hget(k: string, f: string) { calls.push('hget'); return ((kv.get(k) as Record<string, unknown>) ?? {})[f] ?? null; },
    async hset(k: string, o: Record<string, unknown>) { calls.push('hset'); kv.set(k, { ...((kv.get(k) as object) ?? {}), ...o }); return 1; },
    async hgetall(k: string) { calls.push('hgetall'); return (kv.get(k) as Record<string, unknown>) ?? null; },
    async hdel(k: string, ...fs: string[]) {
      calls.push('hdel');
      const h = { ...((kv.get(k) as Record<string, unknown>) ?? {}) };
      fs.forEach((f) => delete h[f]);
      kv.set(k, h);
      return fs.length;
    },
  };
  return api;
}
