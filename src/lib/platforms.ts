/**
 * Every AI platform the product names: the answer engines prompts run against (AI Visibility) and
 * the assistants, crawlers and search engines AI Traffic sees. One entry per platform, so ChatGPT
 * has one name, one logo and one series colour on every page and in every chart.
 *
 * Free of React: API routes import it too. Colours are token references, never literals.
 */

interface PlatformInfo {
  label: string
  /**
   * Path under /public. Absent: the default mark. Missing logos are site favicons downloaded into the
   * repo by scripts/fetch-platform-logos.mjs, never hot-linked.
   */
  logo?: string
  /** Series colour where the platform is plotted. Absent: the neutral "other" grey. */
  color?: string
}

const DEFAULT_PLATFORM_LOGO = '/provider-logos/default.svg'

const PLATFORMS: Record<string, PlatformInfo> = {
  all: { label: 'All Platforms', color: 'var(--owner-other)' },
  chatgpt: { label: 'ChatGPT', logo: '/provider-logos/openai.png', color: 'var(--platform-chatgpt)' },
  openai: { label: 'OpenAI', logo: '/provider-logos/openai.png' },
  gemini: { label: 'Gemini', logo: '/provider-logos/gemini.png', color: 'var(--platform-gemini)' },
  perplexity: { label: 'Perplexity', logo: '/provider-logos/perplexity.png', color: 'var(--platform-perplexity)' },
  claude: { label: 'Claude', logo: '/provider-logos/anthropic.png', color: 'var(--platform-claude)' },
  anthropic: { label: 'Anthropic', logo: '/provider-logos/anthropic.png' },
  'google-ai-overview': { label: 'Google AI Overview', logo: '/provider-logos/google.png', color: 'var(--platform-google-ai-overview)' },
  'google-ai-mode': { label: 'Google AI Mode', logo: '/provider-logos/google.png', color: 'var(--platform-google-ai-mode)' },
  copilot: { label: 'Copilot', logo: '/provider-logos/copilot.png', color: 'var(--platform-copilot)' },
  google: { label: 'Google', logo: '/provider-logos/google.png' },
  bing: { label: 'Bing', logo: '/provider-logos/Bing.svg' },
  you: { label: 'You.com', logo: '/provider-logos/You.com.png' },
  poe: { label: 'Poe', logo: '/provider-logos/poe.ico' },
  phind: { label: 'Phind' },
  kagi: { label: 'Kagi', logo: '/provider-logos/kagi.png' },
  grok: { label: 'Grok', logo: '/provider-logos/grok logo.webp' },
  deepseek: { label: 'DeepSeek', logo: '/provider-logos/deepseek.png' },
  bytedance: { label: 'ByteDance', logo: '/provider-logos/bytedance icon.png' },
  yandex: { label: 'Yandex', logo: '/provider-logos/yandex icon.png' },
  twitter: { label: 'X', logo: '/provider-logos/Twitter icon.png' },
  meta: { label: 'Meta', logo: '/provider-logos/meta logo.png' },
  amazon: { label: 'Amazon', logo: '/provider-logos/amazon logo.png' },
  apple: { label: 'Apple', logo: '/provider-logos/apple.png' },
  duckduckgo: { label: 'DuckDuckGo', logo: '/provider-logos/duckduckgo.png' },
  commoncrawl: { label: 'Common Crawl', logo: '/provider-logos/commoncrawl.png' },
  mistral: { label: 'Mistral', logo: '/provider-logos/mistral.png' },
  cohere: { label: 'Cohere', logo: '/provider-logos/cohere.png' },
  together: { label: 'Together AI', logo: '/provider-logos/together.png' },
  webzio: { label: 'Webz.io', logo: '/provider-logos/webzio.png' },
  ai21: { label: 'AI21 Labs', logo: '/provider-logos/ai21.png' },
  huggingchat: { label: 'HuggingChat', logo: '/provider-logos/huggingchat.png' },
  character: { label: 'Character.AI', logo: '/provider-logos/character.png' },
  jasper: { label: 'Jasper', logo: '/provider-logos/jasper.png' },
  copyai: { label: 'Copy.ai', logo: '/provider-logos/copyai.png' },
  writesonic: { label: 'Writesonic', logo: '/provider-logos/writesonic.png' },
  baidu: { label: 'Baidu', logo: '/provider-logos/baidu.png' },
  huawei: { label: 'Huawei', logo: '/provider-logos/huawei.png' },
  yahoo: { label: 'Yahoo', logo: '/provider-logos/yahoo.png' },
  other: { label: 'Other' },
}

/** The answer engines a prompt can run on, in picker order. */
export const ANSWER_ENGINES = ['chatgpt', 'gemini', 'perplexity', 'claude', 'google-ai-overview', 'google-ai-mode', 'copilot'] as const

/** The sources AI Traffic can filter by, in picker order, "All Platforms" first. */
const TRAFFIC_SOURCES = [
  'all', 'chatgpt', 'perplexity', 'claude', 'gemini', 'google', 'bing', 'you', 'copilot', 'poe', 'phind', 'kagi',
  'grok', 'bytedance', 'yandex', 'twitter', 'meta', 'amazon', 'apple', 'duckduckgo', 'commoncrawl', 'mistral',
  'cohere', 'together', 'webzio', 'ai21', 'baidu', 'huawei', 'yahoo', 'other',
]

export interface PlatformOption {
  value: string
  label: string
  icon: string
}

export const AI_TRAFFIC_PLATFORMS: PlatformOption[] = TRAFFIC_SOURCES.map((value) => ({
  value, label: platformName(value), icon: platformLogo(value),
}))

/** Display name. An unknown key is title-cased rather than shown as a raw slug. */
export function platformName(p: string): string {
  const known = PLATFORMS[p]?.label
  if (known) return known
  return p ? p.charAt(0).toUpperCase() + p.slice(1) : p
}

/** Logo path, falling back to the default mark. */
export function platformLogo(p: string): string {
  return PLATFORMS[p]?.logo ?? DEFAULT_PLATFORM_LOGO
}

/** Whether the platform has its own logo (rather than the default mark). */
export function hasPlatformLogo(p: string): boolean {
  return !!PLATFORMS[p]?.logo
}

/** Series colour, the same in every chart that plots the platform. */
export function platformColor(p: string | null | undefined): string {
  return (p && PLATFORMS[p]?.color) || 'var(--owner-other)'
}
