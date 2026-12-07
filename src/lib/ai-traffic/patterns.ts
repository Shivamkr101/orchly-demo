/**
 * What counts as AI traffic: crawler user agents, AI assistant referrers, and the utm_source values
 * AI assistants add to links.
 *
 * One list, used by the track route to classify visits and sent to the WordPress plugin on every
 * handshake, so the plugin's pre-filter never falls behind the classifier.
 */

/**
 * Why a bot came, which is the only thing a customer can act on:
 *
 * - AI Citation: an AI fetched the page live because a person asked it something just now.
 * - AI Agent: an AI acting for a person (browsing, buying, coding), not just reading to answer.
 * - AI Indexing: an AI search engine adding the page to the index it answers from.
 * - AI Training: collecting content to train models. Only AI companies send training crawlers;
 *   Google and Apple train on what their search crawlers already fetched, which no request shows.
 * - Search Indexing: classic Google/Bing/Apple search indexing.
 * - Other: a bot we track but that is none of the above, such as a link preview.
 *
 * Each bot's own vendor documentation decides its category, not the company it belongs to: GPTBot
 * trains, OAI-SearchBot indexes for ChatGPT search, ChatGPT-User answers a user.
 */
export type BotCategory = 'AI Citation' | 'AI Agent' | 'AI Indexing' | 'AI Training' | 'Search Indexing' | 'Other'

// Order matters: the first match wins, so a specific token sits above any token it contains.
export const AI_BOT_PATTERNS: { pattern: RegExp; platform: string; botName: string; botType: BotCategory }[] = [
  // OpenAI / ChatGPT
  { pattern: /GPTBot/i, platform: 'chatgpt', botName: 'GPTBot', botType: 'AI Training' },
  { pattern: /ChatGPT-User/i, platform: 'chatgpt', botName: 'ChatGPT-User', botType: 'AI Citation' },
  { pattern: /OAI-SearchBot/i, platform: 'chatgpt', botName: 'OAI-SearchBot', botType: 'AI Indexing' },
  { pattern: /OAI-Operator/i, platform: 'chatgpt', botName: 'OAI-Operator', botType: 'AI Agent' },

  // Anthropic / Claude
  { pattern: /ClaudeBot/i, platform: 'claude', botName: 'ClaudeBot', botType: 'AI Training' },
  { pattern: /Claude-User/i, platform: 'claude', botName: 'Claude-User', botType: 'AI Citation' },
  { pattern: /Claude-Web/i, platform: 'claude', botName: 'Claude-Web', botType: 'AI Citation' },
  { pattern: /Claude-SearchBot/i, platform: 'claude', botName: 'Claude-SearchBot', botType: 'AI Indexing' },
  { pattern: /anthropic-ai/i, platform: 'claude', botName: 'Anthropic-AI', botType: 'AI Training' },
  { pattern: /claude-code/i, platform: 'claude', botName: 'Claude Code', botType: 'AI Agent' },

  // Perplexity
  { pattern: /PerplexityBot/i, platform: 'perplexity', botName: 'PerplexityBot', botType: 'AI Indexing' },
  { pattern: /Perplexity-User/i, platform: 'perplexity', botName: 'Perplexity-User', botType: 'AI Citation' },

  // Google's AI products. Specific tokens first: none of these contain "Googlebot".
  { pattern: /GoogleAgent-Mariner/i, platform: 'gemini', botName: 'GoogleAgent-Mariner', botType: 'AI Agent' },
  { pattern: /Google-Agent/i, platform: 'gemini', botName: 'Google-Agent', botType: 'AI Agent' },
  { pattern: /Gemini-Deep-Research/i, platform: 'gemini', botName: 'Gemini-Deep-Research', botType: 'AI Citation' },
  { pattern: /Google-NotebookLM/i, platform: 'gemini', botName: 'Google-NotebookLM', botType: 'AI Citation' },
  { pattern: /Google-CloudVertexBot/i, platform: 'gemini', botName: 'Google-CloudVertexBot', botType: 'AI Indexing' },

  // Google. GoogleOther and Storebot-Google are Google's own non-search fetchers, not AI training.
  { pattern: /Google-Extended/i, platform: 'gemini', botName: 'Google-Extended', botType: 'AI Training' },
  { pattern: /GoogleOther/i, platform: 'google', botName: 'GoogleOther', botType: 'Search Indexing' },
  { pattern: /Storebot-Google/i, platform: 'google', botName: 'Storebot-Google', botType: 'Search Indexing' },
  { pattern: /Googlebot-Image/i, platform: 'google', botName: 'Googlebot-Image', botType: 'Search Indexing' },
  { pattern: /Googlebot-Video/i, platform: 'google', botName: 'Googlebot-Video', botType: 'Search Indexing' },
  { pattern: /Googlebot-News/i, platform: 'google', botName: 'Googlebot-News', botType: 'Search Indexing' },
  { pattern: /Googlebot/i, platform: 'google', botName: 'Googlebot', botType: 'Search Indexing' },

  // Microsoft / Bing
  { pattern: /Bingbot/i, platform: 'bing', botName: 'Bingbot', botType: 'Search Indexing' },
  // Builds link previews for Teams and Outlook.
  { pattern: /MicrosoftPreview/i, platform: 'bing', botName: 'MicrosoftPreview', botType: 'Other' },

  // DuckDuckGo: DuckAssistBot fetches pages for DuckAssist answers; DuckDuckBot is the search index
  { pattern: /DuckAssistBot/i, platform: 'duckduckgo', botName: 'DuckAssistBot', botType: 'AI Citation' },
  { pattern: /duckduckbot/i, platform: 'duckduckgo', botName: 'DuckDuckBot', botType: 'Search Indexing' },

  // Yandex
  { pattern: /yandex/i, platform: 'yandex', botName: 'YandexBot', botType: 'Search Indexing' },

  // ByteDance (TikTok)
  { pattern: /Bytespider/i, platform: 'bytedance', botName: 'Bytespider', botType: 'AI Training' },
  // Purpose undocumented, so not guessed at.
  { pattern: /TikTokSpider/i, platform: 'bytedance', botName: 'TikTokSpider', botType: 'Other' },

  // Common Crawl, the corpus most models train on
  { pattern: /CCBot/i, platform: 'commoncrawl', botName: 'CCBot', botType: 'AI Training' },

  // Amazon
  { pattern: /Amazonbot/i, platform: 'amazon', botName: 'Amazonbot', botType: 'AI Training' },
  // Amazon spells these both ways (Amzn-/Amazon-); one pattern each, since the WordPress plugin
  // matches each pattern as a plain substring.
  { pattern: /Amzn-SearchBot/i, platform: 'amazon', botName: 'Amazon-SearchBot', botType: 'AI Indexing' },
  { pattern: /Amazon-SearchBot/i, platform: 'amazon', botName: 'Amazon-SearchBot', botType: 'AI Indexing' },
  { pattern: /Amzn-User/i, platform: 'amazon', botName: 'Amazon-User', botType: 'AI Citation' },
  { pattern: /Amazon-User/i, platform: 'amazon', botName: 'Amazon-User', botType: 'AI Citation' },
  { pattern: /AmazonBuyForMe/i, platform: 'amazon', botName: 'AmazonBuyForMe', botType: 'AI Agent' },

  // Cohere
  { pattern: /cohere-ai/i, platform: 'cohere', botName: 'Cohere-AI', botType: 'AI Training' },

  // You.com
  { pattern: /YouBot/i, platform: 'you', botName: 'YouBot', botType: 'AI Indexing' },

  // Meta. FacebookBot builds link previews, so it is not an AI bot at all.
  { pattern: /meta-externalagent/i, platform: 'meta', botName: 'Meta-ExternalAgent', botType: 'AI Training' },
  { pattern: /meta-externalfetcher/i, platform: 'meta', botName: 'Meta-ExternalFetcher', botType: 'AI Citation' },
  { pattern: /Meta-WebIndexer/i, platform: 'meta', botName: 'Meta-WebIndexer', botType: 'AI Indexing' },
  { pattern: /FacebookBot/i, platform: 'meta', botName: 'FacebookBot', botType: 'Other' },

  // Apple: Applebot indexes for Siri and Spotlight search
  { pattern: /Applebot/i, platform: 'apple', botName: 'Applebot', botType: 'Search Indexing' },

  // xAI / Grok. Twitterbot builds link previews.
  { pattern: /xAI-Bot/i, platform: 'grok', botName: 'xAI-Bot', botType: 'AI Training' },
  { pattern: /GrokBot/i, platform: 'grok', botName: 'GrokBot', botType: 'AI Indexing' },
  { pattern: /Twitterbot/i, platform: 'twitter', botName: 'Twitterbot', botType: 'Other' },

  // Mistral
  { pattern: /MistralBot/i, platform: 'mistral', botName: 'MistralBot', botType: 'AI Training' },
  { pattern: /MistralAI-User/i, platform: 'mistral', botName: 'MistralAI-User', botType: 'AI Citation' },

  // Together AI
  { pattern: /Together-Bot/i, platform: 'together', botName: 'Together-Bot', botType: 'AI Training' },

  // Webz.io
  { pattern: /Webzio-Extended/i, platform: 'webzio', botName: 'Webzio-Extended', botType: 'AI Training' },

  // AI21 Labs
  { pattern: /AI21Bot/i, platform: 'ai21', botName: 'AI21Bot', botType: 'AI Training' },

  // Other search engines
  { pattern: /Baiduspider/i, platform: 'baidu', botName: 'Baiduspider', botType: 'Search Indexing' },
  { pattern: /PetalBot/i, platform: 'huawei', botName: 'PetalBot', botType: 'Search Indexing' },
  { pattern: /Slurp/i, platform: 'yahoo', botName: 'Yahoo Slurp', botType: 'Search Indexing' },

  // OpenAI Codex fetching pages while it works. Last: "codex" is a short token.
  { pattern: /codex/i, platform: 'chatgpt', botName: 'Codex', botType: 'AI Agent' },
];

/** The same rule as botCategorySql(), for rows that arrive without a category. */
export function botCategory(visitorType: string | null | undefined, botName: string | null | undefined): BotCategory | 'Human Visit' {
  if (visitorType === 'human') return 'Human Visit'
  if (botName?.endsWith(' Prefetch')) return 'AI Citation'
  return AI_BOT_PATTERNS.find((p) => p.botName === botName)?.botType ?? 'Other'
}

/**
 * The category as a ClickHouse expression over `visitor_type` and `bot_name`, pasted verbatim into
 * every Tinybird pipe that groups by it (a test holds them to this string).
 *
 * Keyed on the stored bot NAME rather than the stored `bot_type`, because names never changed while
 * types did: this puts every historical row in its current category too. A prefetch (an AI pulling
 * the page just before its user opens it) is named "<Platform> Prefetch" and counts as an assistant.
 */
export function botCategorySql(separator = ' '): string {
  const names = (c: BotCategory) =>
    [...new Set(AI_BOT_PATTERNS.filter((p) => p.botType === c).map((p) => `'${p.botName}'`))].join(', ')
  return [
    'multiIf(',
    "visitor_type = 'human', 'Human Visit',",
    `endsWith(bot_name, ' Prefetch') OR bot_name IN (${names('AI Citation')}), 'AI Citation',`,
    `bot_name IN (${names('AI Agent')}), 'AI Agent',`,
    `bot_name IN (${names('AI Indexing')}), 'AI Indexing',`,
    `bot_name IN (${names('AI Training')}), 'AI Training',`,
    `bot_name IN (${names('Search Indexing')}), 'Search Indexing',`,
    "'Other')",
  ].join(separator)
}

// AI Platform referrer patterns - detect when humans click through from AI platforms
// This is the KEY feature - tracking human traffic that comes FROM AI platforms
export const AI_REFERRER_PATTERNS: { pattern: RegExp; platform: string; platformName: string }[] = [
  // OpenAI / ChatGPT
  { pattern: /chat\.openai\.com/i, platform: 'chatgpt', platformName: 'ChatGPT' },
  { pattern: /chatgpt\.com/i, platform: 'chatgpt', platformName: 'ChatGPT' },
  // Note: openai.com alone might be docs/blog, so we're more specific

  // Perplexity
  { pattern: /perplexity\.ai/i, platform: 'perplexity', platformName: 'Perplexity' },

  // Claude / Anthropic
  { pattern: /claude\.ai/i, platform: 'claude', platformName: 'Claude' },
  // Note: anthropic.com is mostly docs, not chat interface

  // Google AI - Gemini chat interface
  { pattern: /gemini\.google\.com/i, platform: 'gemini', platformName: 'Gemini' },
  { pattern: /bard\.google\.com/i, platform: 'gemini', platformName: 'Gemini' },
  { pattern: /aistudio\.google\.com/i, platform: 'gemini', platformName: 'Google AI Studio' },
  // Note: We do NOT include google.com as it would capture all organic search

  // Microsoft / Bing AI / Copilot
  { pattern: /bing\.com\/chat/i, platform: 'copilot', platformName: 'Bing Chat' },
  { pattern: /copilot\.microsoft\.com/i, platform: 'copilot', platformName: 'Microsoft Copilot' },
  { pattern: /bing\.com\/search\?.*showconv=1/i, platform: 'copilot', platformName: 'Bing AI' },
  // Note: Regular bing.com is just search, not AI

  // You.com
  { pattern: /you\.com/i, platform: 'you', platformName: 'You.com' },

  // Poe (Quora's AI platform)
  { pattern: /poe\.com/i, platform: 'poe', platformName: 'Poe' },

  // Phind (AI search for developers)
  { pattern: /phind\.com/i, platform: 'phind', platformName: 'Phind' },

  // Kagi (AI-powered search)
  { pattern: /kagi\.com/i, platform: 'kagi', platformName: 'Kagi' },

  // Grok (X/Twitter AI)
  { pattern: /x\.com\/i\/grok/i, platform: 'grok', platformName: 'Grok' },
  { pattern: /grok\.x\.ai/i, platform: 'grok', platformName: 'Grok' },

  // DuckDuckGo AI
  { pattern: /duckduckgo\.com\/.*ia=chat/i, platform: 'duckduckgo', platformName: 'DuckDuckGo AI' },
  { pattern: /duck\.ai/i, platform: 'duckduckgo', platformName: 'DuckDuckGo AI' },

  // Mistral AI
  { pattern: /chat\.mistral\.ai/i, platform: 'mistral', platformName: 'Mistral AI' },

  // HuggingChat
  { pattern: /huggingface\.co\/chat/i, platform: 'huggingchat', platformName: 'HuggingChat' },

  // Character.AI
  { pattern: /character\.ai/i, platform: 'character', platformName: 'Character.AI' },

  // Jasper AI
  { pattern: /jasper\.ai/i, platform: 'jasper', platformName: 'Jasper' },

  // Copy.ai
  { pattern: /copy\.ai/i, platform: 'copyai', platformName: 'Copy.ai' },

  // Writesonic
  { pattern: /writesonic\.com/i, platform: 'writesonic', platformName: 'Writesonic' },
];

/**
 * `utm_source` values AI assistants put on the links they cite.
 *
 * ChatGPT appends `utm_source=chatgpt.com` and its in-app browser frequently sends no Referer, so a
 * referrer-only check drops a large share of real ChatGPT clicks.
 */
const AI_UTM_SOURCES: { value: string; platform: string; platformName: string }[] = [
  { value: 'chatgpt.com', platform: 'chatgpt', platformName: 'ChatGPT' },
  { value: 'chatgpt', platform: 'chatgpt', platformName: 'ChatGPT' },
  { value: 'openai', platform: 'chatgpt', platformName: 'ChatGPT' },
  { value: 'perplexity.ai', platform: 'perplexity', platformName: 'Perplexity' },
  { value: 'perplexity', platform: 'perplexity', platformName: 'Perplexity' },
  { value: 'claude.ai', platform: 'claude', platformName: 'Claude' },
  { value: 'claude', platform: 'claude', platformName: 'Claude' },
  { value: 'gemini', platform: 'gemini', platformName: 'Gemini' },
  { value: 'copilot', platform: 'copilot', platformName: 'Microsoft Copilot' },
];

/** The AI platform a page URL's utm_source names, if any. Exact matches only. */
export function detectPlatformFromUtm(pageUrl: string | null | undefined): { platform: string; platformName: string } | null {
  if (!pageUrl) return null;
  let source: string | null = null;
  try {
    source = new URL(pageUrl).searchParams.get('utm_source');
  } catch {
    return null;
  }
  if (!source) return null;
  const value = source.trim().toLowerCase();
  const hit = AI_UTM_SOURCES.find((s) => s.value === value);
  return hit ? { platform: hit.platform, platformName: hit.platformName } : null;
}

/**
 * The same rules as plain strings for the WordPress plugin, which matches with substring checks.
 *
 * Deliberately broader than the regexes (`bing.com/search` without `showconv=1`): the plugin only
 * decides what to send, and the track route still makes the final call.
 */
export function pluginTrackingRules(): {
  ua_tokens: string[];
  referrer_hosts: string[];
  referrer_contains: string[];
  utm_sources: string[];
} {
  const ua = new Set<string>();
  for (const { pattern } of AI_BOT_PATTERNS) ua.add(pattern.source.toLowerCase());

  const hosts = new Set<string>();
  const contains = new Set<string>();
  for (const { pattern } of AI_REFERRER_PATTERNS) {
    let src = pattern.source.replace(/\\\./g, '.').replace(/\\\//g, '/');
    const cut = src.search(/\\\?|\.\*|\?/);
    if (cut >= 0) src = src.slice(0, cut);
    src = src.replace(/\/+$/, '').toLowerCase();
    if (!src) continue;
    if (src.includes('/')) contains.add(src);
    else hosts.add(src);
  }

  return {
    ua_tokens: [...ua],
    referrer_hosts: [...hosts],
    referrer_contains: [...contains],
    utm_sources: AI_UTM_SOURCES.map((s) => s.value),
  };
}
