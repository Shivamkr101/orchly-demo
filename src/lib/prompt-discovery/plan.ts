/**
 * Turning "20 prompts, 20% branded, 25/50/25 intent, 3 topics, 1 market" into exact slots.
 * Plain arithmetic (largest-remainder apportionment), so the mix a person asks for is the mix they
 * get, rather than whatever a model happens to write. The mix is settled per market first and then
 * spread across topics: rounding each topic on its own would lose the small shares (2 branded
 * prompts out of 10 across 4 topics would round to none). The model then fills each slot.
 */

import { INTENTS, type Branding, type Intent, type IntentMix, type Market } from './types';

export interface Slot {
  index: number;
  market: Market;
  topic: string;
  branding: Branding;
  intent: Intent;
  n: number;
}

/** Split `total` across weights so the parts sum to `total` exactly (largest remainder). */
export function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0 || !weights.length) return weights.map(() => 0);
  if (sum <= 0) return apportion(total, weights.map(() => 1));
  const raw = weights.map((w) => (Math.max(0, w) / sum) * total);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out;
}

export function planSlots(opts: {
  count: number;
  markets: Market[];
  topics: string[];
  brandedShare: number;
  intentMix: IntentMix;
}): Slot[] {
  const { count, markets, topics, brandedShare, intentMix } = opts;
  const slots: Slot[] = [];
  if (!topics.length) return slots;
  const perMarket = apportion(count, markets.map(() => 1));

  markets.forEach((market, m) => {
    // The market's exact label mix, as a queue that alternates labels so each topic gets a spread.
    const [branded, nonBranded] = apportion(perMarket[m], [brandedShare, 1 - brandedShare]);
    const groups: { branding: Branding; intent: Intent; left: number }[] = [];
    for (const [branding, n] of [['non_branded', nonBranded], ['branded', branded]] as [Branding, number][]) {
      apportion(n, INTENTS.map((i) => intentMix[i])).forEach((k, i) => { if (k) groups.push({ branding, intent: INTENTS[i], left: k }); });
    }
    const labels: { branding: Branding; intent: Intent }[] = [];
    while (groups.some((g) => g.left > 0)) {
      for (const g of groups) if (g.left > 0) { labels.push({ branding: g.branding, intent: g.intent }); g.left--; }
    }

    // Deal the labels to topics, each topic taking its fair share, always to the topic furthest
    // from its share so labels spread evenly rather than clustering on the first topics.
    const capacity = apportion(perMarket[m], topics.map(() => 1));
    const given = topics.map(() => 0);
    const counts = new Map<string, Slot>();
    for (const label of labels) {
      let pick = -1;
      for (let t = 0; t < topics.length; t++) {
        if (given[t] >= capacity[t]) continue;
        if (pick < 0 || given[t] / capacity[t] < given[pick] / capacity[pick]) pick = t;
      }
      if (pick < 0) break;
      given[pick]++;
      const key = `${pick}|${label.branding}|${label.intent}`;
      const slot = counts.get(key);
      if (slot) slot.n++;
      else counts.set(key, { index: 0, market, topic: topics[pick], branding: label.branding, intent: label.intent, n: 1 });
    }
    for (const s of counts.values()) slots.push({ ...s, index: slots.length });
  });
  return slots;
}
