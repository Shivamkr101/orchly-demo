/**
 * Classifying one tracked request: AI bot, other bot, or a person, and which AI platform sent them.
 * The AI lists themselves live in patterns.ts, shared with the WordPress plugin's pre-filter.
 */
import { AI_BOT_PATTERNS, AI_REFERRER_PATTERNS, type BotCategory } from './patterns'

/** Bots that are not AI. They are recognised only so they are not counted as people, and never stored. */
const GENERAL_BOT_PATTERNS = [
  /\bbot\b/i, /\bcrawler\b/i, /\bspider\b/i, /\bscraper\b/i, /\bfetcher\b/i, /\bcrawl\b/i,
  // HTTP clients
  /^curl\//i, /^wget\//i, /python-requests/i, /^python\//i, /^go-http-client/i,
  /^axios\//i, /^node-fetch/i, /^okhttp/i, /^java\//i, /^scrapy\//i,
  // Headless browsers
  /headless/i, /phantomjs/i, /selenium/i, /puppeteer/i, /playwright/i, /webdriver/i,
  // Monitoring
  /uptimerobot/i, /pingdom/i, /monitor/i, /checker/i, /validator/i, /linkcheck/i,
  // Feed readers
  /feed/i, /aggregator/i, /reader/i,
  // Social link previews
  /facebookexternalhit/i, /linkedinbot/i, /slackbot/i, /discordbot/i,
  // Search engines not in AI_BOT_PATTERNS (Googlebot, Bingbot, Yandex and DuckDuckBot are)
  /baiduspider/i, /sogou/i, /exabot/i, /ia_archiver/i,
  /^[A-Z][a-z]+Bot/i, /compatible.*bot/i, /\(.*bot.*\)/i,
  // Empty or placeholder user agents
  /^$/i, /^-$/i, /^Mozilla\/4\.0$/i,
]

export interface ReferrerMatch {
  platform: string | null
  platformName: string | null
  isAIReferrer: boolean
}

/** The AI platform a referrer URL belongs to, for a person clicking through from an answer. */
export function detectPlatformFromReferrer(referrer: string | null | undefined): ReferrerMatch {
  if (!referrer) return { platform: null, platformName: null, isAIReferrer: false }
  for (const { pattern, platform, platformName } of AI_REFERRER_PATTERNS) {
    if (pattern.test(referrer)) return { platform, platformName, isAIReferrer: true }
  }
  return { platform: null, platformName: null, isAIReferrer: false }
}

export interface AiBotMatch {
  isAIBot: boolean
  platform: string | null
  botName: string | null
  botType: BotCategory | null
}

export function detectAIBot(userAgent: string): AiBotMatch {
  const ua = (userAgent || '').trim()
  if (!ua || ua.length < 3) return { isAIBot: false, platform: null, botName: null, botType: null }
  for (const { pattern, platform, botName, botType } of AI_BOT_PATTERNS) {
    if (pattern.test(ua)) return { isAIBot: true, platform, botName, botType }
  }
  return { isAIBot: false, platform: null, botName: null, botType: null }
}

/** Any bot at all, AI or not. Empty and implausibly short user agents count as bots. */
export function isAnyBot(userAgent: string): boolean {
  const ua = (userAgent || '').trim()
  if (!ua || ua.length < 3) return true

  for (const { pattern } of AI_BOT_PATTERNS) {
    if (pattern.test(ua)) return true
  }
  for (const pattern of GENERAL_BOT_PATTERNS) {
    if (pattern.test(ua)) return true
  }

  const hasBrowserId = /mozilla|chrome|safari|firefox|edge|opera/i.test(ua)
  const hasOSInfo = /windows|mac|linux|android|ios|iphone|ipad/i.test(ua)
  return ua.length < 20 && !hasBrowserId && !hasOSInfo
}
