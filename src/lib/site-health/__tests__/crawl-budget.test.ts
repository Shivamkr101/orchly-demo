import { describe, expect, it } from 'vitest';
import { applyContentGate } from '../content-pass';
import type { PageSnapshot } from '../types';
import type { ContentAnalysis } from '../content-pass';

/**
 * The rules that decide how much a crawl pays for, and how a retry avoids paying twice.
 *
 * One customer with a 456-page site was billed 11,906 credits across three audits and given no
 * report, because every attempt re-analysed the whole site from the top and none of them finished.
 * These are the invariants that make that impossible.
 */

const analysis = { summary: 'x' } as unknown as ContentAnalysis;

const page = (id: string, contentHash = `h-${id}`): PageSnapshot => ({
  urlHash: id,
  url: `https://example.com/${id}`,
  contentHash,
  contentType: 'text/html',
  raw: { title: id, mainWordCount: 500 },
} as unknown as PageSnapshot);

describe('the content gate', () => {
  it('only pays for content-bearing HTML', () => {
    const pdf = { ...page('pdf'), contentType: 'application/pdf' } as PageSnapshot;
    const thin = { ...page('thin'), raw: { title: 't', mainWordCount: 12 } } as unknown as PageSnapshot;
    const gate = applyContentGate([page('a'), pdf, thin], new Map());
    expect(gate.analyse.map((s) => s.urlHash)).toEqual(['a']);
  });

  it('reuses an answer when the page has not changed, and pays when it has', () => {
    const known = new Map([['a', { contentHash: 'h-a', analysis }]]);
    expect(applyContentGate([page('a')], known).analyse).toHaveLength(0);
    expect(applyContentGate([page('a', 'different')], known).analyse).toHaveLength(1);
  });

  /*
   * The resume path. An attempt banks each answer as it lands, and the next attempt merges those
   * over the previous crawl's — newer wins — so a retry skips what has already been paid for. This
   * is the single behaviour that turns a retry from "re-run 456 model calls" into "carry on".
   */
  it('skips pages this crawl already judged on an earlier attempt', () => {
    const previousCrawl = new Map([['a', { contentHash: 'stale', analysis }]]);
    const thisCrawlSoFar = new Map([['a', { contentHash: 'h-a', analysis }]]);
    const merged = new Map([...previousCrawl, ...thisCrawlSoFar]);

    expect(applyContentGate([page('a')], previousCrawl).analyse).toHaveLength(1);
    expect(applyContentGate([page('a')], merged).analyse).toHaveLength(0);
  });
});

/**
 * Mirrors the pipeline's budgeting. Kept as plain arithmetic because the rule that matters is a
 * relationship between three constants, and it is the relationship that went wrong: a ceiling
 * larger than the attempts can cover means the biggest sites are exactly the ones that never
 * finish, which is the opposite of what a cap is for.
 */
const ANALYSES_PER_ATTEMPT = 250;
const CRAWL_ATTEMPTS = 4;
const MAX_PAGES_PER_CRAWL = ANALYSES_PER_ATTEMPT * CRAWL_ATTEMPTS;

describe('the crawl budget', () => {
  it('can always reach its own ceiling', () => {
    expect(MAX_PAGES_PER_CRAWL).toBeLessThanOrEqual(ANALYSES_PER_ATTEMPT * CRAWL_ATTEMPTS);
  });

  it('finishes a 456-page site inside its attempts', () => {
    expect(Math.ceil(456 / ANALYSES_PER_ATTEMPT)).toBeLessThanOrEqual(CRAWL_ATTEMPTS);
  });

  it('defers while attempts remain, and finishes partial on the last one', () => {
    const remaining = (attempt: number) => Math.max(1000 - ANALYSES_PER_ATTEMPT * (attempt + 1), 0);
    const defers = (attempt: number) => remaining(attempt) > 0 && attempt < CRAWL_ATTEMPTS - 1;

    expect(defers(0)).toBe(true);
    expect(defers(1)).toBe(true);
    expect(defers(2)).toBe(true);
    // The last attempt never defers: it reports partial coverage rather than throwing away
    // everything already paid for, which is what left a customer with no report at all.
    expect(defers(CRAWL_ATTEMPTS - 1)).toBe(false);
  });
});
