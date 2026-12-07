/**
 * What a unit of work costs the customer, in credits. Every price derives from USD_PER_CREDIT, so a
 * margin decision is one edit. Metered calls (AI Gateway, DataForSEO) are priced from the exact cost;
 * fixed prices cover vendors that report none, and are marked up on purpose so a model calling a
 * cheap search in a loop still pays. `quota` and `free` features are never charged here.
 */
import { USAGE_FEATURES, type UsageFeature } from './usage-features';

/**
 * USD of vendor cost per credit. The margin lever: it has to cover everything nobody meters (syncs,
 * dashboards, Tinybird, Vercel, Inngest) too. It cannot move far without the plans' credit
 * allowances moving with it.
 */
export const USD_PER_CREDIT = 0.004;

/**
 * Flat prices for work whose vendor cost we cannot see, per billable unit.
 *
 * When `provider-rates.ts` gains a real rate from an invoice, re-derive the matching entry here
 * from it rather than leaving a guess.
 */
const FIXED_UNIT_PRICE: Record<string, number> = {
  'web-search': 4,
  'web-scrape': 2.5,
  'serp-snapshot': 3,
  'screenshot': 2.5,

  /*
   * A key may be `feature:unitKind` where one feature bills more than one kind of unit.
   *
   * build_content_brief is the heaviest agent-side scraping consumer — one search, then a
   * scrape per competitor, up to ten — and it was charging NOTHING. It has no vendor cost (the scraper
   * reports credits, not dollars) and it had no fixed price, so it fell through both paths and
   * priced at zero across 80 calls. The feature was not the problem: `unitKind` simply never
   * reached the pricing function, so a search and a scrape under one feature could not be told
   * apart and neither could be priced.
   *
   * Same rates as doing it by hand. A scrape costs the customer the same whether the agent called
   * scrape_page itself or the brief did it on their behalf; anything else would make the cheaper
   * path the one that hides the cost. A cached brief reports zero units and so still costs nothing.
   */
  'content-brief:search': 4,
  'content-brief:scrape': 2.5,
};

/**
 * One successful contact lookup, whatever it took to get there.
 *
 * NOT per provider credit, which is what this was and which was wrong in two directions. The
 * waterfall spends one Snov credit on an easy domain and six on a hard one (the prospects rung bills
 * 1 plus 1 per person revealed), so charging per provider credit made the same request cost 25
 * credits or 150 depending on machinery the customer cannot see and did not ask about. It also broke
 * the gate: the pre-flight checked for 25 and the settle could take 150, so an org with 30 credits
 * passed the check and went negative.
 *
 * One lookup, one price. The variance is ours to absorb, which is the same reason a miss is free:
 * both are folded into this number rather than itemised at the customer.
 */
export const CONTACT_ENRICHMENT_CREDITS = 12.5;

export interface PricingInput {
  feature: UsageFeature;
  /** Exact vendor cost, when known. */
  costUsd?: number | null;
  /** Billable units, for fixed-price features. Defaults to 1. */
  units?: number | null;
  /**
   * What KIND of unit, where one feature bills several (a content brief buys one search and N
   * scrapes). Priced as `feature:unitKind` when that key exists, falling back to the feature.
   */
  unitKind?: string | null;
}

/**
 * Two decimal places, nearest — NOT `Math.ceil` to a whole credit.
 *
 * Rounding a cheap call up to the next whole credit is a markup that lands hardest on the cheapest
 * work: measured over a month at the old peg it charged 2.8% above true cost overall and 9.5% on
 * site-health checks, against 0.5% on images, and the tax grows with the peg (~69% on site-health
 * at this one).
 *
 * Two decimals rather than full precision because a credit is a number a person reads on a bill;
 * `credits` is `numeric` in usage_events and credit_ledger, and consume_credits takes
 * `p_credits numeric`, so nothing downstream needed changing. The residual tax is 0.00%.
 *
 * Rounding to nearest also avoids a second leak: `ceil` per model CALL rounds a four-step turn up
 * four times (89 credits where the whole turn rounded once is 87).
 */
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Credits to charge for one recorded call.
 *
 * Returns 0 for anything the customer does not pay for, which is most rows: quota-funded visibility
 * work, free platform work, and any failed call. A caller that wants to know *why* it is zero should
 * look at the feature's `funding`, not infer it from the number.
 */
export function creditsFor({ feature, costUsd, units, unitKind }: PricingInput): number {
  const def = USAGE_FEATURES[feature];
  if (!def || def.funding !== 'credits') return 0;

  // Most specific first: a feature that bills one kind of unit names itself and never notices this.
  const fixed = (unitKind ? FIXED_UNIT_PRICE[`${feature}:${unitKind}`] : undefined)
    ?? FIXED_UNIT_PRICE[feature];
  if (fixed != null) return round2(fixed * Math.max(units ?? 1, 0));

  // Metered: price from the real figure. No cost means no charge — we never guess upward at the
  // customer's expense, and the gap is already visible as cost_source 'unknown'.
  if (costUsd == null || costUsd <= 0) return 0;
  return round2(costUsd / USD_PER_CREDIT);
}

/**
 * Rough credits for one chat turn, for the pre-flight check before a stream opens.
 *
 * 50, not 250. This is what decides whether a nearly-empty balance may start a question at all, and
 * 250 was 7.6x the median turn even at the old peg — it was refusing turns it had no business
 * refusing. Measured September turns at the current peg: median ~16, p90 ~42. 50 covers the p90
 * with a little room, and a turn that overruns is still charged in full and still finishes.
 */
export const CHAT_TURN_ESTIMATE = 50;
