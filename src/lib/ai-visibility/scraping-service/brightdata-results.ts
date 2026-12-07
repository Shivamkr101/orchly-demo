/**
 * Shapes shared by the engine runners, and the per-engine step from one Bright Data record to a
 * ScrapingResult. A builder throws when the record has no usable answer; the runner reports that
 * as a "Processing error".
 */
import type {
  AIModel,
  BrightdataChatGPTResponse,
  BrightdataGeminiResponse,
  BrightdataGoogleAIResponse,
  BrightdataPerplexityCitation,
  BrightdataPerplexityResponse,
  BrightdataPerplexitySource,
  ExtractedCitation,
  ScrapingResult,
} from '../types';
import {
  extractChatGPTCitations,
  extractCitationsFromHTML,
  extractGoogleAICitations,
  extractPerplexityCitations,
  extractTextFromGeminiHTML,
  stripBasicHTML,
} from './brightdata-parse';

/**
 * Who a prompt is run for. Without it a gateway-answered engine (Claude) cannot attribute its model
 * cost to a workspace, and the call goes unrecorded in usage_events while Vercel still bills it.
 */
export interface PromptExecutionContext {
  promptId: string;
  workspaceId: string;
  topicId?: string;
  primaryBrandDomain?: string;
  inngestEventId?: string;
  inngestRunId?: string;
  /** The usage_events feature the model cost is recorded under. Defaults to prompt-tracking. */
  feature?: 'prompt-tracking' | 'perception-scan';
}

export interface PromptInput {
  prompt: string;
  country?: string;
  webSearch?: boolean;
  additionalPrompt?: string;
}

export interface PromptOutcome {
  prompt: string;
  result: ScrapingResult;
  error?: string;
  /** Set when Bright Data queued the prompt and the caller collects it later. */
  snapshotId?: string;
}

/** A record Bright Data has queued rather than answered. */
export interface PendingSnapshotRecord {
  snapshot_id?: string;
  message?: unknown;
}

/** Bright Data does not return a cost; spend is tracked from its billing, not per answer. */
const NO_COST = 0;

export function createEmptyResult(executionDurationMs: number, model: AIModel = 'chatgpt'): ScrapingResult {
  return {
    response: '',
    citations: [],
    metadata: {
      model,
      executionDurationMs,
      method: 'api',
      provider: 'brightdata',
      timestamp: new Date().toISOString(),
      cost: 0,
    },
  };
}

/** web_search_query arrives as a string or a list depending on the dataset version. */
function searchQueries(q: string | string[] | undefined): { joined?: string; list: string[] } {
  if (Array.isArray(q)) return { joined: q.join(', '), list: q };
  return { joined: q || undefined, list: q ? [q] : [] };
}

export function chatgptResult(item: BrightdataChatGPTResponse, executionDurationMs: number): ScrapingResult {
  if (!item.answer_text_markdown && !item.answer_text && !item.answer_html) {
    throw new Error('No answer_text_markdown, answer_text, or answer_html in response');
  }
  // Markdown keeps the answer's formatting for the drawer; plain text and HTML are fallbacks.
  const responseText = item.answer_text_markdown || item.answer_text || stripBasicHTML(item.answer_html);
  const queries = searchQueries(item.web_search_query);
  return {
    response: responseText,
    citations: extractChatGPTCitations(item),
    metadata: {
      model: (item.model || 'chatgpt') as AIModel,
      executionDurationMs,
      method: 'api',
      provider: 'brightdata',
      timestamp: new Date().toISOString(),
      cost: NO_COST,
      webSearchTriggered: item.web_search_triggered || false,
      webSearchQuery: queries.joined,
      webSearchQueries: queries.list,
      hasShoppingResults: item.shopping_visible || false,
      shopping: Array.isArray(item.shopping) ? item.shopping : [],
      hasMapResults: item.is_map || false,
      isMarkdown: !!item.answer_text_markdown,
      rawResponse: item,
      rawHtml: item.answer_html,
    },
  };
}

export function geminiResult(item: BrightdataGeminiResponse, executionDurationMs: number): ScrapingResult {
  // The answer section is cleaner than the whole page.
  const htmlContent = item.answer_section_html || item.answer_html;
  if (!htmlContent) throw new Error('No answer_section_html or answer_html in response');
  return {
    response: extractTextFromGeminiHTML(htmlContent),
    citations: extractCitationsFromHTML(htmlContent),
    metadata: {
      model: 'gemini',
      executionDurationMs,
      method: 'api',
      provider: 'brightdata',
      timestamp: item.timestamp || new Date().toISOString(),
      cost: NO_COST,
      rawResponse: item,
      rawHtml: htmlContent,
    },
  };
}

export function perplexityResult(item: BrightdataPerplexityResponse, executionDurationMs: number): ScrapingResult {
  return {
    response: item.answer_text_markdown || item.answer_text || '',
    citations: extractPerplexityCitations(item),
    metadata: {
      model: 'perplexity',
      executionDurationMs,
      method: 'api',
      provider: 'brightdata',
      timestamp: item.timestamp || new Date().toISOString(),
      cost: NO_COST,
      webSearchTriggered: (item.web_search_query?.length ?? 0) > 0,
      webSearchQuery: item.web_search_query?.join(', '),
      webSearchQueries: item.web_search_query || [],
      isMarkdown: !!item.answer_text_markdown,
      rawResponse: item,
      rawHtml: item.answer_html,
    },
  };
}

/** Thrown for a Google AI Mode record with no answer: reported as is, not as a processing error. */
export class NoAnswerError extends Error {}

export function googleAIModeResult(item: BrightdataGoogleAIResponse, executionDurationMs: number): ScrapingResult {
  // The AI Mode dataset returns only the answer fields; organic results live in another dataset.
  const hasAnswerText = !!(item.answer_text_markdown?.trim() || item.answer_text?.trim());
  const hasAnswerHtml = !!item.answer_html?.trim();
  if (!hasAnswerText && !hasAnswerHtml) throw new NoAnswerError('No AI Mode response available for this query');
  return {
    response: item.answer_text_markdown || item.answer_text || '',
    citations: extractGoogleAICitations(item),
    metadata: {
      model: 'google-ai-mode',
      executionDurationMs,
      method: 'api',
      provider: 'brightdata',
      timestamp: item.timestamp || new Date().toISOString(),
      cost: NO_COST,
      isMarkdown: !!item.answer_text_markdown,
      rawResponse: item,
      rawHtml: item.answer_html,
    },
  };
}

/**
 * A finished snapshot record. The snapshot endpoint does not say which engine it holds, so this is
 * the union of the fields every engine's record may carry.
 */
export interface SnapshotRecord extends PendingSnapshotRecord {
  error?: string;
  status?: unknown;
  model?: string;
  answer_text?: string;
  answer_text_markdown?: string;
  answer_html?: string;
  answer_section_html?: string;
  links_attached?: BrightdataChatGPTResponse['links_attached'];
  references?: unknown[];
  search_sources?: unknown[];
  citations?: BrightdataPerplexityCitation[];
  sources?: BrightdataPerplexitySource[];
  web_search_triggered?: boolean;
  web_search_query?: string | string[];
  shopping_visible?: boolean;
  shopping?: unknown[];
  is_map?: boolean;
}

export function hasAnswer(item: SnapshotRecord): boolean {
  return !!(item.answer_text || item.answer_html || item.answer_section_html || item.answer_text_markdown);
}

export function snapshotResult(item: SnapshotRecord, snapshotId: string, executionDurationMs: number): ScrapingResult {
  let plainText = '';
  if (item.answer_text) plainText = item.answer_text;
  else if (item.answer_text_markdown) plainText = item.answer_text_markdown;
  else if (item.answer_section_html) plainText = extractTextFromGeminiHTML(item.answer_section_html);
  else if (item.answer_html) plainText = stripBasicHTML(item.answer_html);

  let citations: ExtractedCitation[] = [];
  const html = item.answer_section_html || item.answer_html;
  if (item.links_attached || item.references) citations = extractChatGPTCitations(item);
  else if (html) citations = extractCitationsFromHTML(html);
  else if (item.citations) citations = extractPerplexityCitations(item);

  const queries = searchQueries(item.web_search_query);
  return {
    response: plainText,
    citations,
    metadata: {
      model: (item.model || 'chatgpt') as AIModel,
      executionDurationMs,
      method: 'api',
      provider: 'brightdata',
      timestamp: new Date().toISOString(),
      cost: NO_COST,
      webSearchTriggered: item.web_search_triggered || false,
      webSearchQuery: queries.joined,
      webSearchQueries: queries.list,
      hasShoppingResults: item.shopping_visible || false,
      shopping: Array.isArray(item.shopping) ? item.shopping : [],
      hasMapResults: item.is_map || false,
      markdownResponse: item.answer_text_markdown,
      rawResponse: item,
      rawHtml: item.answer_html || item.answer_section_html,
      snapshotId,
    },
  };
}
