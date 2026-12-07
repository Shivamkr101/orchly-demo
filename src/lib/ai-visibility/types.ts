/**
 * Prompt-tracking types: the engines, the Bright Data dataset inputs and responses per engine, and
 * the scrape result every engine is normalized into. Bright Data's loose fields (citations that
 * change shape, shopping cards, maps) are `unknown` and parsed where they are read.
 */

export type AIModel =
  | 'chatgpt'
  | 'gemini'
  | 'perplexity'
  | 'google-ai-mode'
  | 'google-ai-overview'
  | 'claude'
  | 'copilot';

type ExecutionMethod = 'api';

export interface BrightdataConfig {
  apiKey: string;
  baseUrl: string;
}

export interface BrightdataChatGPTInput {
  url: string;
  prompt: string;
  country?: string;
  web_search?: boolean;
  additional_prompt?: string;
}

export interface BrightdataChatGPTResponse {
  url: string;
  prompt: string;
  country?: string;
  web_search?: boolean;
  additional_prompt?: string;

  answer_html: string;
  answer_text: string;
  answer_text_markdown: string;

  /** The engine model that answered, e.g. "gpt-5". */
  model?: string;
  web_search_triggered?: boolean;
  web_search_query?: string;

  /** Plain URLs on older snapshots, citation objects on newer ones. */
  links_attached?: (string | { url: string; text: string; position: number })[];
  citations?: unknown;
  references?: unknown[];

  shopping?: unknown[];
  shopping_visible?: boolean;

  recommendations?: unknown[];
  is_map?: boolean;
  map?: unknown;
  search_sources?: unknown[];

  answer_section_html?: string;
  response_raw?: string;
  /** Position in a batch request. */
  index?: number | null;

  error?: string;
}

export interface BrightdataGeminiInput {
  url: string;
  prompt: string;
  index: number;
  country?: string;
}

export interface BrightdataGeminiResponse {
  url: string;
  prompt: string;
  index?: number;

  answer_html: string;
  answer_section_html?: string;

  model?: string;
  timestamp?: string;

  /** The request, echoed back. */
  input?: {
    url: string;
    prompt: string;
    index: number;
    country: string;
  };

  error?: string;
}

export interface BrightdataPerplexityInput {
  url: string;
  prompt: string;
  index?: string | number;
  country?: string;
}

export interface BrightdataPerplexitySource {
  title: string;
  url: string;
  description: string | null;
  position: number;
}

export interface BrightdataPerplexityCitation {
  url: string;
  title: string;
  domain: string;
  position: string;
}

export interface BrightdataPerplexityResponse {
  url: string;
  prompt: string;
  index?: number | null;

  answer_text: string;
  answer_text_markdown: string;
  answer_html: string;
  answer_section_html?: string;

  sources: BrightdataPerplexitySource[];
  citations: BrightdataPerplexityCitation[];

  /** The searches Perplexity ran (the fan-out queries). */
  web_search_query?: string[];

  source_html?: string;
  is_shopping_data?: boolean;
  shopping_data?: unknown;
  response_raw?: string;
  exported_markdown?: string | null;
  related_prompts?: string[];
  timestamp?: string;

  /** The request, echoed back. */
  input?: {
    url: string;
    prompt: string;
    index: string | number;
    country: string;
  };

  error?: string;
}

export interface BrightdataGoogleAIInput {
  url: string;
  prompt: string;
  country?: string;
}

interface BrightdataGoogleAICitation {
  url: string;
  title: string;
  description: string;
  icon: string | null;
  domain: string;
  cited: boolean;
}

interface BrightdataGoogleAILinkAttached {
  url: string;
  text: string;
  position: number;
}

export interface BrightdataGoogleAIResponse {
  url: string;
  prompt: string;
  country?: string;
  index?: number | null;

  answer_text: string;
  answer_text_markdown: string;
  answer_html: string;

  links_attached: BrightdataGoogleAILinkAttached[];
  citations: BrightdataGoogleAICitation[];

  timestamp?: string;

  /** The request, echoed back. */
  input?: {
    url: string;
    prompt: string;
    country: string;
  };

  error?: string;
}

/** One engine answer, normalized across engines and providers. */
export interface ScrapingResult {
  /** Plain-text answer. */
  response: string;
  citations: ExtractedCitation[];
  metadata: {
    model: AIModel;
    executionDurationMs: number;
    method: ExecutionMethod;
    provider: string;
    timestamp: string;
    cost: number;
    webSearchTriggered?: boolean;
    /** The fan-out queries joined into one string, for display. */
    webSearchQuery?: string;
    /** The fan-out queries as the engine ran them. */
    webSearchQueries?: string[];
    hasShoppingResults?: boolean;
    /** Raw shopping[] product cards, normalized by lib/shopping. */
    shopping?: unknown[];
    hasMapResults?: boolean;
    markdownResponse?: string;
    isMarkdown?: boolean;
    /** The provider's full response, for debugging. */
    rawResponse?: unknown;
    rawHtml?: string;
    /** Set when the result came from a queued snapshot. */
    snapshotId?: string;
  };
}

/** What kind of content a cited page is. Kept in sync with citation-classifier's enums. */
export type ContentType =
  | 'news'
  | 'listicle'
  | 'how-to'
  | 'review'
  | 'comparison'
  | 'case-study'
  | 'interview'
  | 'video'
  | 'podcast'
  | 'infographic'
  | 'research'
  | 'report'
  | 'docs'
  | 'wiki'
  | 'product'
  | 'landing'
  | 'forum'
  | 'social'
  | 'press-release'
  | 'faq'
  | 'glossary'
  | 'other';

/** What kind of site a cited page is on. Kept in sync with citation-classifier's enums. */
export type SourceType =
  | 'news'
  | 'blog'
  | 'corporate'
  | 'academic'
  | 'government'
  | 'wiki'
  | 'reddit'
  | 'youtube'
  | 'x-twitter'
  | 'facebook'
  | 'instagram'
  | 'tiktok'
  | 'linkedin'
  | 'github'
  | 'stack-overflow'
  | 'medium'
  | 'substack'
  | 'hacker-news'
  | 'quora'
  | 'other';

export interface ExtractedCitation {
  url: string;
  domain: string;
  title?: string;
  snippet?: string;
  position: number;
  type: 'direct' | 'reference' | 'shopping' | 'organic';
  contentType?: ContentType;
  sourceType?: SourceType;
}

export interface ExecutePromptParams {
  promptId: string;
  topicId: string;
  model: string;
  organizationId: string;
  workspaceId: string;
  primaryBrandDomain: string;
  promptText: string;
  /** Defaults to 'US'. */
  country?: string;
}
