/**
 * One canonical colour per bot type. Everything that shows a bot type reads from here, so a colour
 * always means one type, never the platform that sent the bot.
 */

import type { BadgeTone } from '@/components/ui/badge';

export interface BotTypeStyle {
  /** Label shown to the user. */
  label: string;
  /** Tag colour (Badge tone). */
  tone: BadgeTone;
  /** Series colour for charts: the same tone's solid token. */
  color: string;
  /** Plain-English explanation, used for tooltips. */
  description: string;
}

function style(label: string, tone: BadgeTone, description: string): BotTypeStyle {
  return { label, tone, color: `var(--tone-${tone}-solid)`, description };
}

/**
 * The canonical types, each with its own distinct tone: the four bot categories from
 * AI_BOT_PATTERNS, people clicking through from an AI answer, and everything else.
 */
export const BOT_TYPE_STYLES: Record<string, BotTypeStyle> = {
  'AI Citation': style('AI Citation', 'green', 'An AI fetching your page live to answer someone\'s question: the visit behind a citation.'),
  'AI Agent': style('AI Agent', 'purple', 'An AI acting for a person, such as browsing, shopping or coding, rather than only reading to answer.'),
  'AI Indexing': style('AI Indexing', 'blue', 'An AI search engine adding your page to the index it answers from.'),
  'AI Training': style('AI Training', 'amber', 'An AI company\'s crawler collecting content to train its models.'),
  'Search Indexing': style('Search Indexing', 'orange', 'A traditional search engine such as Google, Bing or Apple indexing your page. Google and Apple may also use these crawls for their AI unless your robots.txt opts out.'),
  'Human Visit': style('Human Visit', 'pink', 'A real person who landed on your site by clicking a link inside an AI answer.'),
  Other: style('Other', 'gray', 'A bot that is not AI or search, such as a social link preview.'),
};

const OTHER = BOT_TYPE_STYLES.Other;

/**
 * Raw values that can reach us, mapped to a canonical type. Tinybird reads already return the
 * category; these cover older stored values from before the current categories and the old
 * display labels, for anything that still carries them.
 */
const ALIASES: Record<string, string> = {
  Search: 'AI Indexing',
  Crawler: 'AI Training',
  Prefetch: 'AI Citation',
  'AI Referral': 'Human Visit',
  'Search AI': 'AI Indexing',
  'AI Crawler': 'AI Training',
  'AI Chatbot': 'AI Citation',
  unknown: 'Other',
};

/** Resolve any raw bot-type value to its canonical style. Never throws; unknown becomes 'Other'. */
export function botTypeStyle(raw: string | null | undefined): BotTypeStyle {
  if (!raw) return OTHER;
  return BOT_TYPE_STYLES[raw] ?? BOT_TYPE_STYLES[ALIASES[raw]] ?? OTHER;
}
