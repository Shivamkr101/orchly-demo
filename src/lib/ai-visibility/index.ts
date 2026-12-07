/**
 * Prompt tracking: buy an engine answer from Bright Data, detect brands in it (grounded-detector:
 * a deterministic gazetteer plus one verified LLM call), resolve them to canonical brand_ids, store the
 * execution, and publish event-level analytics.
 */
import { ExecutionStore } from './execution-store';
import { BrightdataService } from './scraping-service/brightdata';
import { getBrandResolver } from '@/lib/brand-identity/resolver';
import { detectGrounded, type DetectedBrand, type DetectedProduct } from './analysis-service/grounded-detector';
import { classifyCitation } from './analysis-service/citation-classifier';
import { publishExecutionToTinybird } from '@/lib/tinybird/publish';
import { signalVisibilityDataLanded } from './data-version';
import { storeShopping } from '@/lib/shopping/store';
import { storeProductMentions } from '@/lib/shopping/mentions';
import { normalizeBrightdataShopping } from '@/lib/shopping/normalize';
import { workspaceCanAccess } from '@/lib/entitlements/server';
import { errorMessage } from '@/lib/errors';
import { log } from '@/lib/log';
import type { Db } from '@/lib/supabase/db';
import type { ExecutePromptParams, AIModel, ScrapingResult } from './types';

/** Shorter answers are refusals or errors; detecting brands in them only adds noise. */
const MIN_RESPONSE_LENGTH = 50;

/** One detected brand in the shape the execution row's analysis keeps. */
interface StoredBrandMention {
  brandName: string;
  domain: string;
  isPrimaryBrand: boolean;
  rank: number;
  mentionCount: number;
  firstPosition: number;
  contextSentence: string;
  detectionMethod: DetectedBrand['groundedBy'];
  sentiment: DetectedBrand['sentimentScore'];
  sentimentLabel: DetectedBrand['sentimentLabel'];
}

export interface ResponseAnalysis {
  detectedBrands: StoredBrandMention[];
  citationsByDomain: Map<string, { urls: string[]; titles: string[] }>;
  rawCitations: Array<{ domain?: string; url?: string; title?: string }>;
  method: 'grounded';
  confidence: number;
}

type PromptOutcome = { status: 'completed'; executionId: string; brandMentioned: boolean };

export class VisibilityTrackingService {
  private storageService: ExecutionStore;
  private scrapingService: BrightdataService;

  constructor(supabase: Db) {
    this.storageService = new ExecutionStore(supabase);
    this.scrapingService = new BrightdataService();
  }

  /**
   * Analyse a scraped answer and store it: grounded detection, canonical brand ids, the Postgres
   * execution row, then analytics (fire-and-forget).
   */
  async analyzeAndStoreResponse(params: {
    workspaceId: string;
    topicId: string;
    promptId: string;
    promptText: string;
    model: string;
    country: string;
    primaryBrandDomain?: string;
    responseText: string;
    /** Markdown of the same answer (Bright Data `answer_text_markdown`); stored for display only. */
    markdownResponse?: string;
    citations: Array<{ domain?: string; url?: string; title?: string }>;
    executionDurationMs: number;
    cost: number;
    webSearchQueries?: string[];
    /** Raw Bright Data shopping[] cards, normalized here; every engine can return them. */
    shopping?: unknown;
    shoppingVisible?: boolean;
  }): Promise<{
    executionId: string;
    brandMentioned: boolean;
    brandRank: number | null;
    totalBrandsDetected: number;
    competitorsMentioned: string[];
    analysisData: ResponseAnalysis;
  }> {
    const {
      workspaceId, topicId, promptId, promptText, model, country,
      primaryBrandDomain, responseText: rawResponse, citations,
    } = params;
    const logger = log.child({ workspace_id: workspaceId, prompt_id: promptId, model });

    const supabase = this.storageService.supabase;
    const responseText = rawResponse?.trim() || '';
    const eventTime = new Date();

    const resolver = await getBrandResolver(supabase, workspaceId);

    let brands: DetectedBrand[] = [];
    let answerProducts: DetectedProduct[] = [];
    if (responseText.length >= MIN_RESPONSE_LENGTH) {
      const known = resolver.getKnownBrandInputs();
      // Product extraction costs output tokens, so only Shopping workspaces pay for it. The plan
      // lookup is cached for a minute, and a failed lookup just skips products for this answer.
      const extractProducts = await workspaceCanAccess(supabase, workspaceId, 'shopping')
        .then((a) => a.allowed).catch(() => false);
      const detection = await detectGrounded(responseText, known, {
        db: supabase, workspaceId, promptId, executionModel: model,
      }, { extractProducts });
      brands = detection.brands;
      answerProducts = detection.products;
    } else {
      logger.info('response too short, skipping analysis', { chars: responseText.length });
    }

    const detectedBrands: StoredBrandMention[] = [];
    for (const b of brands) {
      // Identity by name only: a guessed domain would merge unrelated brands.
      const resolved = await resolver.resolve(b.name, null);
      detectedBrands.push({
        brandName: resolved?.canonicalName || b.name,
        domain: resolved?.primaryDomain || (b.name ? b.name.toLowerCase() : 'unknown'),
        isPrimaryBrand: resolved?.isPrimary || false,
        rank: b.rank,
        mentionCount: b.mentionCount,
        firstPosition: b.firstPosition,
        contextSentence: b.evidence || '',
        detectionMethod: b.groundedBy,
        sentiment: b.sentimentScore,
        sentimentLabel: b.sentimentLabel,
      });
    }

    const citationsByDomain = new Map<string, { urls: string[]; titles: string[] }>();
    for (const c of citations || []) {
      const dom = (c.domain || '').toLowerCase();
      if (!dom) continue;
      if (!citationsByDomain.has(dom)) citationsByDomain.set(dom, { urls: [], titles: [] });
      const e = citationsByDomain.get(dom)!;
      e.urls.push(c.url || '');
      e.titles.push(c.title || '');
    }

    const primaryDetected = detectedBrands.find((b) => b.isPrimaryBrand);
    const brandMentioned = !!primaryDetected;
    const brandRank = primaryDetected?.rank ?? null;
    const totalBrandsDetected = detectedBrands.length;
    const competitorsMentioned = detectedBrands.filter((b) => !b.isPrimaryBrand).map((b) => b.domain);

    const analysisData: ResponseAnalysis = {
      detectedBrands,
      citationsByDomain,
      rawCitations: citations,
      method: 'grounded',
      confidence: 1,
    };

    const executionId = await this.storageService.storeExecution({
      workspaceId,
      topicId,
      promptId,
      promptText,
      model,
      country,
      status: 'completed',
      responseText: rawResponse,
      markdownResponse: params.markdownResponse,
      executionDurationMs: params.executionDurationMs,
      cost: params.cost,
      totalBrandsDetected,
      analysisResult: analysisData,
      webSearchQueries: params.webSearchQueries,
    });

    // Everything below is enrichment after the scrape was bought and stored, so a failure must never
    // propagate: the caller's retry would buy the same scrape again. `void fn(args)` alone is not
    // enough, because building the arguments can throw synchronously; hence the try/catch as well.
    try {
      const cards = normalizeBrightdataShopping(params.shopping);
      if (cards.length > 0 || answerProducts.length > 0) {
        const shopCtx = { executionId, workspaceId, topicId, promptId, platform: model, country, eventTime };
        void (async () => {
          const resolved = cards.length ? await storeShopping(shopCtx, cards, resolver, supabase) : [];
          await storeProductMentions(shopCtx, resolved, answerProducts, resolver, supabase);
        })().catch((err: unknown) => logger.error('shopping enrichment failed', err, { execution_id: executionId }));
      }
    } catch (err) {
      void logger.error('shopping enrichment failed', err, { execution_id: executionId });
    }

    // Once the rows have landed, signal it: the debounced ai-visibility-data-version function turns a
    // batch of these into one 'visibility' data-version bump, which retires the cached views.
    try {
      void publishExecutionToTinybird({
        ctx: {
          executionId, workspaceId, topicId, promptId,
          platform: model, country, measurementSurface: 'ui_scrape',
          status: 'completed',
          executionDurationMs: params.executionDurationMs,
          costUsd: params.cost,
          eventTime,
        },
        resolver,
        brands,
        citations: (citations || []).map((c, i) => ({
          domain: c.domain,
          url: c.url,
          title: c.title,
          position: i + 1,
          ...classifyCitation(c),
        })),
        primaryDomain: resolver.getOwnPrimaryDomain() || primaryBrandDomain,
        fanoutQueries: params.webSearchQueries,
      })
        .then((r) => { if (r.ok) signalVisibilityDataLanded(workspaceId); })
        .catch((err: unknown) => logger.error('analytics publish failed', err, { execution_id: executionId }));
    } catch (err) {
      void logger.error('analytics publish failed', err, { execution_id: executionId });
    }

    return { executionId, brandMentioned, brandRank, totalBrandsDetected, competitorsMentioned, analysisData };
  }

  /**
   * Start a prompt for the Inngest executor, without waiting on Bright Data's async queue.
   *
   * `completed` when the engine answered inside the synchronous request (analysed and stored),
   * `pending` with a snapshot id when Bright Data queued it. The executor then collects the snapshot
   * with collectSnapshot: after Bright Data's webhook when `awaitWebhook` (see
   * src/lib/brightdata/snapshot-webhook.ts), otherwise one short look per step between sleeps.
   * A failure stores a failed execution and throws.
   */
  async startPrompt(params: ExecutePromptParams): Promise<
    | PromptOutcome
    | { status: 'pending'; snapshotId: string; startedAt: number; awaitWebhook?: boolean }
  > {
    const { model, promptText, country = 'US' } = params;
    const startedAt = Date.now();
    try {
      if (!promptText) throw new Error('Prompt text is required');
      const started = await this.scrapingService.startSinglePrompt(model as AIModel, promptText, {
        country,
        webSearch: true,
      }, this.executionContext(params));
      if (started.status === 'pending') {
        log.child({ workspace_id: params.workspaceId, prompt_id: params.promptId, model }).info('snapshot queued', {
          snapshot_id: started.snapshotId,
          collect: started.awaitWebhook ? 'webhook' : 'polled',
        });
        return { status: 'pending', snapshotId: started.snapshotId, startedAt, awaitWebhook: started.awaitWebhook };
      }
      const stored = await this.storeScrapingResult(params, started.result);
      return { status: 'completed', executionId: stored.executionId, brandMentioned: stored.brandMentioned };
    } catch (error) {
      const message = errorMessage(error);
      // A warning, not an error report: engine failures are routine and counted by the circuit breaker.
      log.child({ workspace_id: params.workspaceId, prompt_id: params.promptId, model }).warn('prompt execution failed', { error: message });
      await this.storeFailedExecution(params, message);
      throw new Error(`Prompt execution failed: ${message}`);
    }
  }

  /**
   * One look at a queued snapshot. `pending` stores nothing; `completed` analyses and stores the
   * answer. A failed look is reported as pending with its reason, because a status read that errors
   * is not a failed scrape: the caller keeps looking until its own schedule runs out.
   */
  async collectSnapshot(params: ExecutePromptParams, snapshotId: string, startedAt: number): Promise<
    | PromptOutcome
    | { status: 'pending'; detail: string }
  > {
    let check;
    try {
      check = await this.scrapingService.checkSnapshotOnce(snapshotId, startedAt);
    } catch (error) {
      return { status: 'pending', detail: `last check failed: ${errorMessage(error, String(error))}` };
    }
    if (check.status === 'pending') return { status: 'pending', detail: check.detail };
    const stored = await this.storeScrapingResult(params, check.result);
    return { status: 'completed', executionId: stored.executionId, brandMentioned: stored.brandMentioned };
  }

  /** Store a scrape that never produced an answer. */
  async storeFailedExecution(params: ExecutePromptParams, reason: string): Promise<void> {
    const { promptId, topicId, model, workspaceId, promptText, country = 'US' } = params;
    await this.storageService.storeExecution({
      workspaceId,
      topicId,
      promptId,
      promptText,
      model: model as string,
      country,
      status: 'failed',
      errorMessage: reason,
      responseText: '',
      executionDurationMs: 0,
      cost: 0,
      totalBrandsDetected: 0,
      analysisResult: {
        detectedBrands: [],
        citationsByDomain: new Map(),
        method: 'failed',
      },
    });
  }

  private async storeScrapingResult(params: ExecutePromptParams, scrapingResult: ScrapingResult) {
    const { promptId, topicId, model, workspaceId, promptText, primaryBrandDomain, country = 'US' } = params;
    return this.analyzeAndStoreResponse({
      workspaceId,
      topicId,
      promptId,
      promptText,
      model: model as string,
      country,
      primaryBrandDomain,
      responseText: scrapingResult.response,
      markdownResponse: scrapingResult.metadata.markdownResponse,
      citations: scrapingResult.citations || [],
      executionDurationMs: scrapingResult.metadata.executionDurationMs,
      cost: scrapingResult.metadata.cost,
      webSearchQueries: scrapingResult.metadata.webSearchQueries,
      shopping: scrapingResult.metadata.shopping,
      shoppingVisible: scrapingResult.metadata.hasShoppingResults,
    });
  }

  /** Who the prompt runs for, so an engine answered through AI Gateway (Claude) records its cost. */
  private executionContext(params: ExecutePromptParams) {
    return {
      promptId: params.promptId,
      workspaceId: params.workspaceId,
      topicId: params.topicId,
      primaryBrandDomain: params.primaryBrandDomain,
    };
  }
}
