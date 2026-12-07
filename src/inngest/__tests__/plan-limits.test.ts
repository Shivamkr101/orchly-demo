/**
 * Inngest rejects the whole app sync when one function asks for more concurrency than the plan
 * allows, and keeps running the last good sync. A limit of 10 on Sitemap Sync Run did that from
 * 29 Sep to 2 Oct 2026: every function added or changed in between never ran.
 */
import { describe, expect, it } from 'vitest';
import '@edition/server';

const PLAN_CONCURRENCY_LIMIT = 5;

describe('Inngest plan limits', () => {
  it('no function asks for more concurrency than the plan allows', async () => {
    const { allFunctions } = await import('../functions');
    const over: string[] = [];
    for (const fn of allFunctions() as unknown as { id: (prefix?: string) => string; opts: { concurrency?: unknown } }[]) {
      const c = fn.opts.concurrency;
      const limits = (Array.isArray(c) ? c : c == null ? [] : [c]).map((x) => (typeof x === 'number' ? x : (x as { limit: number }).limit));
      if (limits.some((l) => l > PLAN_CONCURRENCY_LIMIT)) over.push(`${fn.id()}: ${limits.join(', ')}`);
    }
    expect(over).toEqual([]);
    // Importing every function loads most of the app; beside the rest of the suite that takes 5 to 10 s.
  }, 60_000);
});
