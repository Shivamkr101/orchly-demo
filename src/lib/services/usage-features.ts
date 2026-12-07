/**
 * The closed list of things that can spend money, and who pays for each. Closed so a typo is a
 * compile error rather than a new free-text name that splits a spend report; adding a surface means
 * adding a line here, deliberately. Funding sits beside each feature (FeatureFunding). Everything here
 * is metered; only `credits` is ever billed.
 */

/**
 * Who pays:
 *   credits  discretionary work the user asked for. Metered and charged.
 *   quota    AI visibility, paid by the tracked-prompt limit: one scrape yields detection, sentiment,
 *            citations and fan-outs, so billing per feature would charge three times for one purchase.
 *   free     platform cost of goods: setup, onboarding, background analysis. Never charged.
 */
type FeatureFunding = 'credits' | 'quota' | 'free';

export interface FeatureDef {
  /** Human label for dashboards. */
  label: string;
  /** The product area, for rolling many features into one line. */
  area: 'agent' | 'content' | 'visibility' | 'outreach' | 'research' | 'platform';
  funding: FeatureFunding;
}

export const USAGE_FEATURES = {
  // Agent platform
  'agent-run':          { label: 'Agent run',            area: 'agent',   funding: 'credits' },
  'agent-chat':         { label: 'Agent chat',           area: 'agent',   funding: 'credits' },
  'doc-chat':           { label: 'Document editor chat', area: 'agent',   funding: 'credits' },
  'collection-column':  { label: 'Collection AI column', area: 'agent',   funding: 'credits' },
  'image-generation':   { label: 'Image generation',     area: 'agent',   funding: 'credits' },

  // Content
  'content-brief':      { label: 'Content brief',        area: 'content', funding: 'credits' },
  // Site Health covers two action types under one feature: `crawl` (URL fetches, no model) and
  // `content-pass` (one model call per content-bearing page). Credits rather than free because
  // §20.2 designs a credit ceiling that stops a crawl at the boundary, and a ceiling on something
  // funded as free would be a ceiling on nothing. It is the largest per-workspace cost on the
  // platform, so it is the one place the model has to be enforced rather than assumed.
  'site-health':        { label: 'Site Health crawl',    area: 'content', funding: 'credits' },
  // A pull request drafted by the coding agent in a sandbox. Billed by the model
  // tokens it used, like any agent run; it only runs when a person presses Draft pull request.
  'site-fix':           { label: 'Site fix pull request', area: 'content', funding: 'credits' },

  // Outreach
  'outreach-writer':    { label: 'Outreach email',       area: 'outreach', funding: 'credits' },
  'outreach-classify':  { label: 'Reply classification', area: 'outreach', funding: 'credits' },
  'contact-enrichment': { label: 'Contact enrichment',   area: 'outreach', funding: 'credits' },
  'social-comment':     { label: 'Social comment',       area: 'outreach', funding: 'credits' },
  // The background half of social listening: relevance/sentiment classification of scraped Reddit
  // threads, and the keyword generation that seeds a scan. Free rather than credits because nobody
  // asks for it per call — it runs on a cron over every active workspace, and charging for work the
  // customer did not initiate is a billing bug, not a pricing decision.
  'social-listening':   { label: 'Social listening scan', area: 'outreach', funding: 'free' },

  // Research tools (agent-callable, billed per call)
  'web-search':         { label: 'Web search',           area: 'research', funding: 'credits' },
  'web-scrape':         { label: 'Page scrape',          area: 'research', funding: 'credits' },
  'serp-snapshot':      { label: 'SERP snapshot',        area: 'research', funding: 'credits' },
  'screenshot':         { label: 'Screenshot',           area: 'research', funding: 'credits' },
  'keyword-research':   { label: 'Keyword research',     area: 'research', funding: 'credits' },
  'backlink-data':      { label: 'Backlink data',        area: 'research', funding: 'credits' },
  // One SEO Research search (domain, keywords, backlinks or gap report), at the fixed report price
  // in lib/seo-research/pricing.ts. The event carries the credits; cost_usd is the real vendor cost.
  'seo-research':       { label: 'SEO Research',         area: 'research', funding: 'credits' },

  // AI visibility — funded by the tracked-prompt quota, never by credits
  'prompt-tracking':            { label: 'Prompt scan',        area: 'visibility', funding: 'quota' },
  'prompt-tracking-detection':  { label: 'Brand detection',    area: 'visibility', funding: 'quota' },
  'prompt-tracking-sentiment':  { label: 'Sentiment scoring',  area: 'visibility', funding: 'quota' },
  // Recorded in lib/web-data. Quota-funded, not credits: one citation page is scraped ONCE globally
  // and reused by every workspace that cites it, so there is no single customer to bill. The row
  // exists to make the volume of the largest scraping consumer visible.
  'citation-page-scan':         { label: 'Citation page scan', area: 'visibility', funding: 'quota' },
  // Every embedding call on the platform, not only the visibility ones. It is one endpoint with one
  // cost profile called from nine unrelated modules, so splitting it per caller would scatter the
  // cheapest surface we have across nine report lines and explain nothing.
  'page-embeddings':            { label: 'Embeddings',         area: 'visibility', funding: 'quota' },
  'shopping-visibility':        { label: 'Shopping visibility',area: 'visibility', funding: 'quota' },
  'topics-generator':           { label: 'Topic generation',   area: 'visibility', funding: 'quota' },
  'prompts-generator':          { label: 'Prompt generation',  area: 'visibility', funding: 'quota' },
  // Perception: the weekly brand-focused prompt set (evaluate, objection, head to head, best for,
  // fact). Part of the AI visibility plan but outside the tracked-prompt limit, so it gets its own
  // lines: the scrapes, and the analysis (prompt generation, statement extraction, fact judging).
  'perception-scan':            { label: 'Perception scan',    area: 'visibility', funding: 'quota' },
  'perception-analysis':        { label: 'Perception analysis',area: 'visibility', funding: 'quota' },

  // Platform — our cost of goods, never charged
  'brand-kit-generator':  { label: 'Brand kit setup',      area: 'platform', funding: 'free' },
  // Brand Brain: drafting facts from the website and uploaded files, and checking new ones against
  // what is known. Background upkeep of the context every agent reads, so it is never charged.
  'brand-brain':          { label: 'Brand Brain upkeep',   area: 'platform', funding: 'free' },
  'keyword-generator':    { label: 'Keyword suggestions',  area: 'platform', funding: 'free' },
  // The daily sitemap crawl behind search (kind site), internal linking and content-gap reasoning.
  // Free because it runs on a cron over every live workspace and nobody asks for it per call.
  'content-index':        { label: 'Content index crawl',  area: 'platform', funding: 'free' },
  // One scrape per signup, feeding the topic, keyword, voice and brand-kit generators.
  // Separate from brand-kit-generator because that name would misattribute a call that four
  // different generators consume.
  'onboarding-scrape':    { label: 'Onboarding scrape',    area: 'platform', funding: 'free' },
  'recommendation-engine':{ label: 'Recommendations',      area: 'platform', funding: 'free' },  // not yet wired

  /**
   * The catch-all, and it is meant to be embarrassing.
   *
   * Nothing should ever be logged as `other` on purpose. It exists because the alternative to a
   * visible bucket is an invisible one: a surface that spends money under a name no report knows
   * about simply vanishes from the totals, and a total that is quietly missing a line is worse than
   * one with an ugly line in it. If `other` has spend in it, that is a bug with a price tag.
   */
  'other': { label: 'Unclassified', area: 'platform', funding: 'free' },
} as const satisfies Record<string, FeatureDef>;

export type UsageFeature = keyof typeof USAGE_FEATURES;
