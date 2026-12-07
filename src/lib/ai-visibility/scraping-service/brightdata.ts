/**
 * Buys AI engine answers: ChatGPT, Gemini, Perplexity and Google AI Mode from Bright Data datasets,
 * Google AI Overview from its Google Search dataset, and Claude through AI Gateway. Every engine
 * returns the same ScrapingResult, so the caller stores and analyses them alike.
 */
import type {
  BrightdataConfig,
  BrightdataChatGPTInput,
  BrightdataChatGPTResponse,
  BrightdataGeminiInput,
  BrightdataGeminiResponse,
  BrightdataPerplexityInput,
  BrightdataPerplexityResponse,
  BrightdataGoogleAIInput,
  BrightdataGoogleAIResponse,
  ScrapingResult,
  AIModel,
} from '../types';
import { performBrightDataGoogleSearch } from '@/lib/brightdata/google-search';
import { reserveBrightdataRecords } from '@/lib/brightdata/daily-budget';
import { snapshotWebhookDelivery } from '@/lib/brightdata/snapshot-webhook';
import { errorMessage } from '@/lib/errors';
import { BRIGHTDATA_REQUEST_TIMEOUT_MS, BRIGHTDATA_SCRAPE_TIMEOUT_MS, brightdataErrorMessage } from '@/lib/brightdata/timeouts';
import { log } from '@/lib/log';
import { sleep } from '@/lib/utils/sleep';
import { extractAIOverviewCitations } from './brightdata-parse';
import {
  chatgptResult,
  createEmptyResult,
  geminiResult,
  googleAIModeResult,
  hasAnswer,
  NoAnswerError,
  perplexityResult,
  snapshotResult,
  type PendingSnapshotRecord,
  type PromptExecutionContext,
  type PromptInput,
  type PromptOutcome,
  type SnapshotRecord,
} from './brightdata-results';
import { executeClaudeBatch } from './claude-engine';

export type { PromptExecutionContext } from './brightdata-results';

const logger = log.child({ route: 'brightdata' });

type DatasetModel = 'chatgpt' | 'gemini' | 'perplexity' | 'google-ai-mode';

const DATASET_IDS: Record<DatasetModel, string> = {
  chatgpt: 'gd_m7aof0k82r803d5bjm',
  gemini: 'gd_mbz66arm2mf9cu856y',
  perplexity: 'gd_m7dhdot1vw9a7gc1n',
  'google-ai-mode': 'gd_mcswdt6z2elth3zqr2',
};

const LABELS: Record<DatasetModel, string> = {
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  perplexity: 'Perplexity',
  'google-ai-mode': 'Google AI Mode',
};

/** Engines bought from a Bright Data dataset through executeBatchPrompts itself (see the budget). */
const BUDGETED_DATASET_ENGINES = new Set<AIModel>(['chatgpt', 'gemini', 'perplexity', 'google-ai-mode']);

/** Engines that can run as an async /trigger job reporting to our webhook (see triggerSinglePrompt). */
const WEBHOOK_DATASET_ENGINES: ReadonlySet<AIModel> = BUDGETED_DATASET_ENGINES;

function isDatasetModel(model: AIModel): model is DatasetModel {
  return model in DATASET_IDS;
}

function snapshotIdOf(item: PendingSnapshotRecord): string | null {
  return item.snapshot_id && item.message ? item.snapshot_id : null;
}

type StartResult =
  | { status: 'ready'; result: ScrapingResult }
  | { status: 'pending'; snapshotId: string; awaitWebhook?: boolean };

export class BrightdataService {
  private config: BrightdataConfig;

  constructor(config?: Partial<BrightdataConfig>) {
    this.config = {
      apiKey: config?.apiKey || process.env.BRIGHTDATA_API_KEY || '',
      baseUrl: config?.baseUrl || 'https://api.brightdata.com/datasets/v3',
    };

    if (!this.config.apiKey) {
      throw new Error('Brightdata API key is required');
    }
  }

  /** Run one prompt and wait for its answer, polling a queued snapshot inline. */
  async executeSinglePrompt(
    model: AIModel,
    prompt: string,
    options?: Omit<PromptInput, 'prompt'>,
    context?: PromptExecutionContext
  ): Promise<ScrapingResult> {
    const results = await this.executeBatchPrompts(model, [{ prompt, ...options }], context ? [context] : undefined);

    if (results.length === 0) {
      throw new Error('No results returned from Brightdata');
    }
    if (results[0].error) {
      throw new Error(`Brightdata execution failed: ${results[0].error}`);
    }
    return results[0].result;
  }

  /**
   * Start ONE prompt without waiting on Bright Data's async queue.
   *
   * `ready` when the engine answered within the synchronous request (or is not a snapshot engine at
   * all), `pending` with a snapshot id when Bright Data queued it. The caller then collects it with
   * checkSnapshotOnce, one short request at a time, instead of this process blocking for up to ten
   * minutes. Errors are thrown with the same "Brightdata execution failed:" prefix as
   * executeSinglePrompt, so everything that classifies failures by message keeps working.
   */
  async startSinglePrompt(
    model: AIModel,
    prompt: string,
    options?: Omit<PromptInput, 'prompt'>,
    context?: PromptExecutionContext
  ): Promise<StartResult> {
    // Webhook delivery where it is configured: no synchronous answer, but no polling either.
    const delivery = WEBHOOK_DATASET_ENGINES.has(model) ? snapshotWebhookDelivery() : null;
    if (delivery) {
      const { snapshotId } = await this.triggerSinglePrompt(model, prompt, options, delivery);
      return { status: 'pending', snapshotId, awaitWebhook: true };
    }

    const results = await this.executeBatchPrompts(model, [{ prompt, ...options }], context ? [context] : undefined, { deferSnapshots: true });
    if (results.length === 0) {
      throw new Error('No results returned from Brightdata');
    }
    const [first] = results;
    if (first.error) {
      throw new Error(`Brightdata execution failed: ${first.error}`);
    }
    if (first.snapshotId) {
      return { status: 'pending', snapshotId: first.snapshotId };
    }
    return { status: 'ready', result: first.result };
  }

  /**
   * Start ONE prompt as an async Bright Data job that reports back to our webhook when it is done.
   *
   * /trigger with `endpoint` + `auth_header` is Bright Data's documented, retried delivery; /scrape
   * has no documented completion callback. Bright Data POSTs the finished records to
   * `delivery.endpoint` with the snapshot id in the `dca-collection-id` header; the webhook route
   * turns that into SNAPSHOT_READY_EVENT and the executor collects the snapshot with
   * checkSnapshotOnce, exactly as it does for a polled one.
   *
   * Errors carry the same "Brightdata execution failed:" prefix as startSinglePrompt.
   */
  async triggerSinglePrompt(
    model: AIModel,
    prompt: string,
    options: Omit<PromptInput, 'prompt'> | undefined,
    delivery: { endpoint: string; authHeader: string }
  ): Promise<{ snapshotId: string }> {
    if (!WEBHOOK_DATASET_ENGINES.has(model) || !isDatasetModel(model)) {
      throw new Error(`Brightdata execution failed: ${model} has no async dataset`);
    }
    await reserveBrightdataRecords(1, `ai-visibility:${model}`);

    const params = new URLSearchParams({
      dataset_id: DATASET_IDS[model],
      include_errors: 'true',
      format: 'json',
      endpoint: delivery.endpoint,
      auth_header: delivery.authHeader,
    });
    let response: Response;
    try {
      response = await fetch(`${this.config.baseUrl}/trigger?${params}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.config.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: [this.buildDatasetInput(model, { prompt, ...options }, 0)] }),
        // A trigger only queues the job and answers at once; bounded so a hung connection fails fast.
        signal: AbortSignal.timeout(BRIGHTDATA_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const message = brightdataErrorMessage(`${LABELS[model]} trigger`, error, BRIGHTDATA_REQUEST_TIMEOUT_MS);
      throw new Error(`Brightdata execution failed: trigger request failed: ${message}`);
    }
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(`Brightdata execution failed: Brightdata API failed: ${response.status} - ${errorText}`);
    }
    const body: { snapshot_id?: unknown } | null = await response.json().catch(() => null);
    const snapshotId = body?.snapshot_id;
    if (typeof snapshotId !== 'string' || !snapshotId) {
      throw new Error(`Brightdata execution failed: trigger returned no snapshot_id: ${JSON.stringify(body).slice(0, 300)}`);
    }
    return { snapshotId };
  }

  /**
   * The dataset input for one prompt. One builder for /scrape and /trigger, so the two ways of
   * buying an answer can never ask Bright Data different questions.
   */
  private buildDatasetInput(
    model: DatasetModel,
    p: PromptInput,
    index: number
  ): BrightdataChatGPTInput | BrightdataGeminiInput | BrightdataPerplexityInput | BrightdataGoogleAIInput {
    switch (model) {
      case 'chatgpt':
        return {
          url: 'https://chatgpt.com/',
          prompt: p.prompt,
          country: p.country || '',
          web_search: p.webSearch ?? true,
          additional_prompt: p.additionalPrompt || '',
        };
      case 'gemini':
        // Bright Data's Gemini dataset takes no country.
        return { url: 'https://gemini.google.com/', prompt: p.prompt, index: index + 1 };
      case 'perplexity':
        return { url: 'https://www.perplexity.ai', prompt: p.prompt, index: index + 1, country: p.country || 'US' };
      case 'google-ai-mode':
        return { url: 'https://google.com/aimode', prompt: p.prompt, country: p.country || 'US' };
    }
  }

  /**
   * Run prompts on one engine; results come back in the order of `prompts`.
   *
   * With deferSnapshots, a pending snapshot id is handed back for the caller to collect; otherwise
   * the snapshot is polled inline.
   */
  async executeBatchPrompts(
    model: AIModel,
    prompts: PromptInput[],
    executionContext?: PromptExecutionContext[],
    options: { deferSnapshots?: boolean } = {}
  ): Promise<PromptOutcome[]> {
    const startTime = Date.now();
    const deferSnapshots = options.deferSnapshots ?? false;

    /*
     * The daily volume ceiling, reserved before anything is bought. Only the dataset engines are
     * counted here: Claude is not Bright Data at all, and AI Overview goes through
     * performBrightDataGoogleSearch, which reserves its own record so it is never counted twice.
     * Thrown rather than returned as a per-prompt error so no caller can mistake it for an answer.
     */
    if (BUDGETED_DATASET_ENGINES.has(model)) {
      await reserveBrightdataRecords(prompts.length, `ai-visibility:${model}`);
    }

    switch (model) {
      case 'chatgpt':
        return this.runDatasetBatch<BrightdataChatGPTResponse>(model, chatgptResult, prompts, startTime, deferSnapshots);
      case 'gemini':
        return this.runDatasetBatch<BrightdataGeminiResponse>(model, geminiResult, prompts, startTime, deferSnapshots);
      case 'perplexity':
        return this.runDatasetBatch<BrightdataPerplexityResponse>(model, perplexityResult, prompts, startTime, deferSnapshots);
      case 'google-ai-mode':
        return this.runDatasetBatch<BrightdataGoogleAIResponse>(model, googleAIModeResult, prompts, startTime, deferSnapshots);
      case 'google-ai-overview':
        return this.executeGoogleAIOverviewBatch(prompts);
      case 'claude':
        return executeClaudeBatch(prompts, startTime, executionContext);
      default:
        throw new Error(`Model ${model} not yet implemented`);
    }
  }

  /**
   * One synchronous /scrape request for a dataset engine. Each record is an answer, an error, or a
   * snapshot Bright Data queued instead of answering; a failed request fails every prompt in it.
   */
  private async runDatasetBatch<T extends PendingSnapshotRecord & { error?: string }>(
    model: DatasetModel,
    build: (item: T, executionDurationMs: number) => ScrapingResult,
    prompts: PromptInput[],
    startTime: number,
    deferSnapshots: boolean
  ): Promise<PromptOutcome[]> {
    const label = LABELS[model];
    // ChatGPT asks for JSON explicitly; the others keep Bright Data's default format.
    const isChatGPT = model === 'chatgpt';
    const url = `${this.config.baseUrl}/scrape?dataset_id=${DATASET_IDS[model]}&notify=false&include_errors=true${isChatGPT ? '&format=json' : ''}`;
    const input = prompts.map((p, index) => this.buildDatasetInput(model, p, index));

    logger.info(`Executing ${prompts.length} ${label} prompts via Brightdata API`);

    try {
      // Every engine is bounded, and the bound covers reading the body too: an engine left without
      // one could hold the job until the function was killed.
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ input }),
        signal: AbortSignal.timeout(BRIGHTDATA_SCRAPE_TIMEOUT_MS),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Brightdata API failed: ${response.status} - ${errorText}`);
      }

      const rawData: T | T[] | null = await response.json();
      const executionDurationMs = Date.now() - startTime;
      logger.debug(`Received ${label} raw response`, { detail: JSON.stringify(rawData).substring(0, 500) });

      let data: T[];
      if (Array.isArray(rawData)) data = rawData;
      else if (rawData && typeof rawData === 'object') data = [rawData];
      else throw new Error(`Unexpected ${label} response format: ${typeof rawData}`);

      logger.info(`Received ${data.length} ${label} responses in ${executionDurationMs}ms`);

      return await Promise.all(
        data.map(async (item, index): Promise<PromptOutcome> => {
          const originalPrompt = prompts[index].prompt;
          const short = originalPrompt.substring(0, 50);

          const snapshotId = snapshotIdOf(item);
          if (snapshotId) {
            logger.debug(`${label} snapshot still in progress for "${short}..." (ID: ${snapshotId})`);
            return this.handleSnapshotResponse(snapshotId, originalPrompt, model, startTime, deferSnapshots);
          }

          if (item.error) {
            logger.warn(`Error for prompt "${short}...": ${item.error}`);
            return { prompt: originalPrompt, result: createEmptyResult(executionDurationMs, model), error: item.error };
          }

          try {
            const result = build(item, executionDurationMs);
            logger.debug(`Processed ${label} response for "${originalPrompt.substring(0, 30)}..." - ${result.response.length} chars, ${result.citations.length} citations`);
            return { prompt: originalPrompt, result, error: undefined };
          } catch (parseError) {
            const empty = createEmptyResult(executionDurationMs, model);
            if (parseError instanceof NoAnswerError) {
              logger.debug(`${label} has no answer for "${short}..." - treating as empty`);
              return { prompt: originalPrompt, result: empty, error: parseError.message };
            }
            logger.warn(`Failed to process ${label} response for "${short}..."`, { err: parseError });
            return { prompt: originalPrompt, result: empty, error: `Processing error: ${errorMessage(parseError)}` };
          }
        })
      );
    } catch (error) {
      void logger.error(`${label} batch execution failed`, error);
      const message = brightdataErrorMessage(`${label} /scrape request`, error, BRIGHTDATA_SCRAPE_TIMEOUT_MS);
      return prompts.map((p) => ({
        prompt: p.prompt,
        result: createEmptyResult(Date.now() - startTime, model),
        error: message,
      }));
    }
  }

  /**
   * A snapshot Bright Data queued. Deferred, the id goes back to the caller: the prompt executor
   * collects it with one short check per Inngest step and a step.sleep in between, so the wait is
   * spent asleep instead of holding one of the account's concurrency slots. Otherwise it is polled
   * here.
   */
  private async handleSnapshotResponse(
    snapshotId: string,
    originalPrompt: string,
    model: AIModel,
    startTime: number,
    deferSnapshots: boolean
  ): Promise<PromptOutcome> {
    if (deferSnapshots) {
      return { prompt: originalPrompt, result: createEmptyResult(Date.now() - startTime, model), error: undefined, snapshotId };
    }

    try {
      const snapshotResult = await this.pollSnapshot(snapshotId, startTime);
      logger.debug(`${model} snapshot ${snapshotId} completed after polling`);
      return { prompt: originalPrompt, result: snapshotResult, error: undefined };
    } catch (pollError) {
      const message = errorMessage(pollError);
      logger.warn(`${model} snapshot polling failed: ${message}`);
      return {
        prompt: originalPrompt,
        result: createEmptyResult(Date.now() - startTime, model),
        error: `Snapshot polling failed: ${message}`,
      };
    }
  }

  /**
   * Google AI Overview through Bright Data's Google Search dataset, which returns the parsed
   * overview (aio_text, aio_citations). The synchronous SERP API never returns a parsed overview,
   * so it would report "no AI Overview" even when Google showed one.
   */
  private async executeGoogleAIOverviewBatch(prompts: PromptInput[]): Promise<PromptOutcome[]> {
    logger.info(`Executing ${prompts.length} Google AI Overview prompts via Brightdata Google Search dataset`);

    return Promise.all(
      prompts.map(async (p): Promise<PromptOutcome> => {
        const originalPrompt = p.prompt;
        const promptStartTime = Date.now();
        try {
          const search = await performBrightDataGoogleSearch({
            keyword: p.prompt,
            country: p.country || 'US',
            language: 'en',
          });
          const executionDurationMs = Date.now() - promptStartTime;
          const aioText = (search?.aio_text || '').trim();

          if (!aioText) {
            logger.debug(`No AI Overview available for "${originalPrompt.substring(0, 50)}..."`);
            return {
              prompt: originalPrompt,
              result: createEmptyResult(executionDurationMs, 'google-ai-overview'),
              error: 'No AI Overview available in Google SERP for this query',
            };
          }

          const { citations } = extractAIOverviewCitations(
            Array.isArray(search.aio_citations) ? search.aio_citations : [],
            Array.isArray(search.organic) ? search.organic : [],
          );

          return {
            prompt: originalPrompt,
            result: {
              response: aioText,
              citations,
              metadata: {
                model: 'google-ai-overview',
                executionDurationMs,
                method: 'api',
                provider: 'brightdata',
                timestamp: new Date().toISOString(),
                cost: 0,
                isMarkdown: false,
                rawResponse: search,
              },
            },
            error: undefined,
          };
        } catch (error) {
          logger.warn(`Google AI Overview SERP failed for "${originalPrompt.substring(0, 50)}..."`, { err: error });
          return {
            prompt: originalPrompt,
            result: createEmptyResult(Date.now() - promptStartTime, 'google-ai-overview'),
            error: brightdataErrorMessage('Google AI Overview search', error, BRIGHTDATA_SCRAPE_TIMEOUT_MS),
          };
        }
      })
    );
  }

  /**
   * Poll a snapshot until it is ready, for the callers that wait inline (perception, the snapshot
   * poller). Prompt tracking does not come through here: it collects with checkSnapshotOnce
   * between Inngest step.sleep calls.
   *
   * The wait must end inside the serverless function's own budget (vercel.json gives the Inngest
   * route 800s). A function killed mid-poll writes no execution row and releases no lock, and each
   * Inngest retry then buys a new scrape. Ten minutes leaves time for detection and storage, and
   * timing out raises a real error, which stores a failed execution.
   */
  async pollSnapshot(snapshotId: string, startTime: number): Promise<ScrapingResult> {
    const maxWaitMs = 10 * 60 * 1000;
    const pollIntervalMs = 10_000;
    const maxAttempts = Math.floor(maxWaitMs / pollIntervalMs);

    logger.debug(`Starting snapshot poll for ${snapshotId} (max ${maxAttempts} attempts)`);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) await sleep(pollIntervalMs);
      try {
        const check = await this.checkSnapshotOnce(snapshotId, startTime);
        if (check.status === 'ready') return check.result;
      } catch (error) {
        if (attempt === maxAttempts) {
          throw new Error(`Snapshot polling failed after ${maxAttempts} attempts: ${errorMessage(error)}`);
        }
        logger.warn(`Snapshot poll attempt ${attempt} failed: ${errorMessage(error)}, will retry...`);
      }
    }

    throw new Error(`Snapshot polling timeout after ${maxWaitMs}ms`);
  }

  /**
   * Look at a snapshot ONCE. `pending` while Bright Data is still working on it, `ready` with the
   * parsed result when it is done; throws when the response is an error. pollSnapshot loops over
   * this inline; the prompt executor calls it once per Inngest step with a step.sleep in between,
   * which is what keeps a slow engine from holding a concurrency slot while it waits.
   */
  async checkSnapshotOnce(
    snapshotId: string,
    startTime: number
  ): Promise<{ status: 'pending'; detail: string } | { status: 'ready'; result: ScrapingResult }> {
    let response: Response;
    try {
      response = await fetch(`${this.config.baseUrl}/snapshot/${snapshotId}?format=json`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.config.apiKey}` },
        // A status read is small. Bounded so one hung connection cannot hold a worker; a timeout is
        // an ordinary error, and every caller treats a failed look as "try again next time".
        signal: AbortSignal.timeout(BRIGHTDATA_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(brightdataErrorMessage(`Snapshot ${snapshotId} status check`, error, BRIGHTDATA_REQUEST_TIMEOUT_MS));
    }

    if (!response.ok) {
      // A snapshot can 404 for a short while after it is queued.
      if (response.status === 404) {
        logger.debug(`Snapshot ${snapshotId} not found yet (404), will retry...`);
        return { status: 'pending', detail: 'not found yet (404)' };
      }
      const errorText = await response.text();
      throw new Error(`Snapshot status check failed: ${response.status} - ${errorText}`);
    }

    const snapshotData: SnapshotRecord | SnapshotRecord[] | null = await response.json();

    if (!Array.isArray(snapshotData) && snapshotData && typeof snapshotData === 'object') {
      const message = snapshotData.message;
      if ((snapshotData.snapshot_id && message) ||
          (typeof message === 'string' && message.toLowerCase().includes('still in progress'))) {
        logger.debug(`Snapshot ${snapshotId} still in progress: ${message || 'processing...'}`);
        return { status: 'pending', detail: String(message || 'still in progress') };
      }
    }

    let data: SnapshotRecord[];
    if (Array.isArray(snapshotData)) {
      data = snapshotData;
    } else if (snapshotData && typeof snapshotData === 'object') {
      if (!hasAnswerFields(snapshotData) && snapshotData.error) {
        throw new Error(`Snapshot error: ${snapshotData.error}`);
      }
      data = [snapshotData];
    } else {
      throw new Error(`Unexpected snapshot response format: ${typeof snapshotData}`);
    }

    // One prompt per snapshot.
    const item = data[0];
    const executionDurationMs = Date.now() - startTime;

    if (item.error) {
      throw new Error(`Snapshot error: ${item.error}`);
    }

    if (!hasAnswer(item)) {
      const envelope = Array.isArray(snapshotData) ? undefined : snapshotData;
      const isStillProcessing =
        includesProgress(item.message) ||
        includesProgress(envelope?.message) ||
        (typeof item.status === 'string' && item.status.toLowerCase() === 'processing');
      if (isStillProcessing) {
        logger.debug(`Snapshot ${snapshotId} appears to still be processing (no answer yet)`);
        return { status: 'pending', detail: 'still processing (no answer yet)' };
      }

      // Treated as not ready yet rather than failed: a record can land before its answer fields.
      logger.warn(`Snapshot ${snapshotId} marked as ready but missing answer fields`, { detail: {
        itemKeys: Object.keys(item),
        itemSample: JSON.stringify(item).substring(0, 500),
      } });
      return { status: 'pending', detail: 'ready but no answer fields yet' };
    }

    const result = snapshotResult(item, snapshotId, executionDurationMs);
    logger.debug(`Snapshot processed: ${result.response.length} chars, ${result.citations.length} citations, ${executionDurationMs}ms total`);
    return { status: 'ready', result };
  }
}

/** Whether a lone snapshot object is an answer record, as opposed to an error body. */
function hasAnswerFields(record: SnapshotRecord): boolean {
  return !!(record.answer_text || record.answer_html || record.answer_section_html);
}

function includesProgress(message: unknown): boolean {
  return typeof message === 'string' && message.toLowerCase().includes('progress');
}
