import { describe, expect, it } from 'vitest';
import { creditsFor, USD_PER_CREDIT, CHAT_TURN_ESTIMATE, CONTACT_ENRICHMENT_CREDITS } from '../credit-pricing';

/**
 * The rate card, pinned.
 *
 * These are prices customers are charged, so a change to any of them should be a decision someone
 * made, not a side effect of editing the peg. The peg and the fixed prices are coupled: the fixed
 * ones are denominated in credits directly, so moving `USD_PER_CREDIT` without re-deriving them
 * changes their real price silently and in the wrong direction. That has to fail a test, not ship.
 */
describe('the peg', () => {
  it('is $0.004 of vendor cost per credit', () => {
    // Change this deliberately, and re-derive FIXED_UNIT_PRICE in the same edit. See the comment
    // on USD_PER_CREDIT for what the allowances can absorb.
    expect(USD_PER_CREDIT).toBe(0.004);
  });
});

describe('metered pricing', () => {
  it('prices from the vendor figure', () => {
    expect(creditsFor({ feature: 'agent-chat', costUsd: 0.04 })).toBe(10);
  });

  /*
   * The reason this is `round`, not `ceil`. A site-health check costs about $0.0056; rounded up to
   * a whole credit it was charged 9.5% above cost, while an image at $0.21 was charged 0.5% above.
   * The markup fell hardest on the cheapest work, and it scaled with the peg.
   */
  it('keeps the fractions rather than rounding a cheap call up to a whole credit', () => {
    expect(creditsFor({ feature: 'site-health', costUsd: 0.0056 })).toBe(1.4);
    expect(creditsFor({ feature: 'agent-chat', costUsd: 0.0645 })).toBe(16.13);
  });

  it('rounds to two decimals, because a credit is a number on a bill', () => {
    expect(creditsFor({ feature: 'agent-chat', costUsd: 0.000011 })).toBe(0);
    expect(creditsFor({ feature: 'agent-chat', costUsd: 0.00009 })).toBe(0.02);
  });

  /*
   * Never guess upward at the customer's expense. A call we could not price records as
   * cost_source 'unknown' and is absorbed; a failed call is not charged either.
   */
  it('charges nothing when the cost is unknown', () => {
    expect(creditsFor({ feature: 'agent-chat', costUsd: null })).toBe(0);
    expect(creditsFor({ feature: 'agent-chat', costUsd: 0 })).toBe(0);
  });

  it('charges nothing for quota- or free-funded work, whatever it cost us', () => {
    expect(creditsFor({ feature: 'prompt-tracking', costUsd: 5 })).toBe(0);
    expect(creditsFor({ feature: 'brand-brain', costUsd: 5 })).toBe(0);
  });
});

describe('fixed prices', () => {
  /*
   * Halved when the peg doubled on 21 Sep 2026, so their REAL price is unchanged. They are the one
   * place a credit number is set by hand rather than derived, which is exactly why they drift.
   */
  it.each([
    ['web-search', 4],
    ['serp-snapshot', 3],
    ['web-scrape', 2.5],
    ['screenshot', 2.5],
  ] as const)('%s costs %d credits per unit', (feature, credits) => {
    expect(creditsFor({ feature, costUsd: null })).toBe(credits);
  });

  it('bills per unit', () => {
    expect(creditsFor({ feature: 'web-search', costUsd: null, units: 3 })).toBe(12);
  });

  it('ignores the vendor cost when a fixed price applies', () => {
    expect(creditsFor({ feature: 'web-search', costUsd: 99 })).toBe(4);
  });

  it('prices one contact lookup, not one provider credit', () => {
    expect(CONTACT_ENRICHMENT_CREDITS).toBe(12.5);
  });
});

/*
 * build_content_brief bills two different kinds of unit under one feature, and until unitKind
 * reached the pricing function neither could be priced: it fell through the fixed path (no key for
 * the feature) and the metered path (Firecrawl reports credits, not dollars) and charged zero
 * across 80 calls, while being the heaviest Firecrawl consumer in the product.
 */
describe('a feature that bills more than one kind of unit', () => {
  it('prices a brief the same as doing the work by hand', () => {
    const search = creditsFor({ feature: 'content-brief', unitKind: 'search', units: 1, costUsd: null });
    const scrapes = creditsFor({ feature: 'content-brief', unitKind: 'scrape', units: 10, costUsd: null });
    expect(search).toBe(creditsFor({ feature: 'web-search', costUsd: null }));
    expect(scrapes).toBe(creditsFor({ feature: 'web-scrape', costUsd: null, units: 10 }));
    expect(search + scrapes).toBe(29);
  });

  it('charges nothing for a cached brief, which does no work', () => {
    expect(creditsFor({ feature: 'content-brief', unitKind: 'search', units: 0, costUsd: null })).toBe(0);
    expect(creditsFor({ feature: 'content-brief', unitKind: 'scrape', units: 0, costUsd: null })).toBe(0);
  });

  it('still falls back to the feature when the unit kind has no price of its own', () => {
    expect(creditsFor({ feature: 'web-search', unitKind: 'search', costUsd: null })).toBe(4);
  });
});

describe('the pre-flight reserve', () => {
  /*
   * What decides whether a nearly-empty balance may START a turn. It was 250 against a median turn
   * of 33 at the old peg — 7.6x — so it refused turns it had no business refusing.
   */
  it('covers the p90 turn without refusing ordinary ones', () => {
    const medianTurn = creditsFor({ feature: 'agent-chat', costUsd: 0.0645 });
    const p90Turn = creditsFor({ feature: 'agent-chat', costUsd: 0.1728 });
    expect(CHAT_TURN_ESTIMATE).toBeGreaterThan(p90Turn);
    expect(CHAT_TURN_ESTIMATE).toBeLessThan(medianTurn * 5);
  });
});
