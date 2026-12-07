/*
 * Organic quick filters: each is a word list sent as "keyword contains any of" (kw_any), applied by
 * every Search Console read to table, KPI cards and chart alike; ticking several widens. Words match
 * anywhere, ignoring case, so each must be safe as a substring ("how " would match "show ").
 */
export interface QuickFilter {
  key: string
  label: string
  /** What it looks for, shown beside it. */
  hint: string
  group: 'Search intent' | 'Query patterns' | 'AI search signals'
  words: string[]
}

export const QUICK_FILTERS: QuickFilter[] = [
  { key: 'comparisons', label: 'Comparisons and alternatives', hint: 'vs, alternative, compare', group: 'Search intent', words: [' vs ', ' vs.', 'versus', 'alternative', 'compare', 'comparison', 'competitor'] },
  { key: 'best', label: 'Best and recommended', hint: 'best, top, recommended', group: 'Search intent', words: ['best ', 'top 10', 'top 5', 'recommended'] },
  { key: 'reviews', label: 'Reviews and trust', hint: 'review, rating, reddit, legit', group: 'Search intent', words: ['review', 'rating', 'reddit', 'legit', 'worth it', 'scam'] },
  { key: 'pricing', label: 'Pricing and costs', hint: 'price, pricing, cost, fees', group: 'Search intent', words: ['price', 'pricing', 'cost', 'fees', ' fee', 'how much'] },
  { key: 'deals', label: 'Deals and discounts', hint: 'cheap, discount, coupon, sale', group: 'Search intent', words: ['cheap', 'discount', 'coupon', 'promo code', 'deal', ' sale'] },
  { key: 'buying', label: 'Buying and booking', hint: 'buy, order, book, demo, quote', group: 'Search intent', words: ['buy ', 'order ', 'book a', 'demo', 'quote', 'near me', 'free trial'] },
  { key: 'howto', label: 'How-to and guides', hint: 'how to, guide, tutorial, tips', group: 'Search intent', words: ['how to', 'guide', 'tutorial', 'tips', 'step by step', 'examples'] },
  { key: 'problems', label: 'Problems and fixes', hint: 'fix, error, issue, not working', group: 'Search intent', words: ['fix', 'error', 'issue', 'not working', 'problem', 'troubleshoot'] },
  { key: 'definitions', label: 'Definitions and meanings', hint: 'what is, definition, meaning', group: 'Search intent', words: ['what is', 'what are', 'definition', 'meaning', 'explained'] },
  { key: 'freshness', label: 'Freshness searches', hint: 'latest, updated, current', group: 'Query patterns', words: ['latest', 'updated', 'current', 'this year', 'new features'] },
  { key: 'prompts', label: 'Prompt-style searches', hint: 'give me, please, can you, help me', group: 'AI search signals', words: ['give me', 'please', 'can you', 'help me', 'i need', 'i want'] },
]

export const quickFilter = (key: string) => QUICK_FILTERS.find((q) => q.key === key)

/** The words of the ticked quick filters, joined for the kw_any param. */
export function quickWords(keys: string[] | undefined): string[] {
  const words = new Set<string>()
  for (const k of keys ?? []) for (const w of quickFilter(k)?.words ?? []) words.add(w)
  return [...words]
}
