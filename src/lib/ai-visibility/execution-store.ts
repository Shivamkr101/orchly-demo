/**
 * Persists one prompt execution: the Postgres row, the response body in the blob store, and the
 * Bright Data volume meter. Brands, citations and fanout queries are not stored here; they are
 * published to the analytics store by publishExecutionToTinybird, which is their source of truth.
 */
import type { Db } from '@/lib/supabase/db'
import type { Database } from '@/types/database'
import { logProviderCall, getOrgIdFromWorkspace } from '@/lib/services/ai-usage-logger'
import { getBlobStore } from '@/lib/blob-store'
import { log } from '@/lib/log'
import { responsePreview } from './response-preview'

type ExecutionInsert = Database['public']['Tables']['ai_prompt_executions']['Insert']

/**
 * The analysis a caller ran on the answer. Callers pass the whole result; only the per-brand
 * mention counts are read here, for total_brand_mentions (the Share of Voice denominator).
 */
interface ExecutionAnalysis {
  detectedBrands: ReadonlyArray<{ mentionCount?: number | null }>
  citationsByDomain?: Map<string, { urls: string[]; titles: string[] }>
  rawCitations?: unknown[]
  method?: string
  confidence?: number
}

export interface StoreExecutionParams {
  workspaceId: string
  topicId: string
  promptId: string
  /** NOT NULL on the row. */
  promptText: string
  model: string
  /** ISO 3166-1 alpha-2, e.g. 'US'. */
  country: string
  status: 'completed' | 'failed'
  errorMessage?: string
  /** The full answer; stored in the blob store, with a preview on the row. */
  responseText: string
  /** The engine's markdown of the same answer, when it sent one: what the answer drawer renders. */
  markdownResponse?: string
  executionDurationMs: number
  cost?: number
  totalBrandsDetected: number
  analysisResult: ExecutionAnalysis
  /** Published to the analytics store with the execution, not stored here. */
  webSearchQueries?: string[]
}

export class ExecutionStore {
  constructor(public supabase: Db) {}

  async storeExecution(params: StoreExecutionParams): Promise<string> {
    const {
      workspaceId,
      topicId,
      promptId,
      promptText,
      model,
      country,
      status,
      errorMessage: failure,
      responseText,
      markdownResponse,
      executionDurationMs,
      cost,
      totalBrandsDetected,
      analysisResult,
    } = params
    const logger = log.child({ workspace_id: workspaceId, prompt_id: promptId, model })

    const row: ExecutionInsert = {
      workspace_id: workspaceId,
      topic_id: topicId,
      prompt_id: promptId,
      prompt_text: promptText,
      model,
      country,
      status,
      error_message: failure,
      // The body lives in the blob store; the preview rides on the row so the Recent Mentions feed
      // and the Responses list never download blobs.
      response_preview: responsePreview(status === 'completed' ? responseText : null),
      execution_duration_ms: executionDurationMs,
      cost_usd: cost,
      total_brands_detected: totalBrandsDetected,
      // Share of Voice reads this.
      ...(status === 'completed' && analysisResult.detectedBrands.length > 0
        ? { total_brand_mentions: analysisResult.detectedBrands.reduce((sum, brand) => sum + (brand.mentionCount || 0), 0) }
        : {}),
      executed_at: new Date().toISOString(),
    }
    const { data: execution, error: execError } = await this.supabase
      .from('ai_prompt_executions').insert(row).select('id').single()

    if (execError || !execution) {
      await logger.error('ai-visibility: failed to store execution', execError)
      throw new Error(`Failed to store execution: ${execError?.message ?? 'no row returned'}`)
    }

    const executionId = execution.id

    /*
     * Every caller stores through here, and the orchestrator runs each (prompt, platform) at most
     * once a day, so this is exactly one row per billable Bright Data scrape. Bright Data bills
     * against a plan rather than per response, so the meter records volume and `provider_volume`
     * derives the rate from the invoice. Failed executions count too: a scrape that came back empty
     * was very likely still billed.
     */
    try {
      const orgId = await getOrgIdFromWorkspace(this.supabase, workspaceId)
      if (orgId) {
        await logProviderCall(this.supabase, {
          organization_id: orgId,
          workspace_id: workspaceId,
          feature: 'prompt-tracking',
          vendor: 'brightdata',
          unitKind: 'scrape',
          units: 1,
          duration_ms: executionDurationMs ?? null,
          status: status === 'completed' ? 'success' : 'error',
          error_message: failure ?? null,
          request_metadata: { prompt_id: promptId, topic_id: topicId, platform: model, country },
        })
      }
    } catch {
      // Metering must never fail an execution that already succeeded.
    }

    // The blob store is the only copy of the body; every reader fetches it from there.
    if (responseText && status === 'completed') {
      try {
        await getBlobStore().putResponse(workspaceId, executionId, {
          response_text: responseText,
          ...(markdownResponse?.trim() ? { markdown_response: markdownResponse } : {}),
        })
      } catch (e) {
        void logger.error('ai-visibility: failed to store response in blob store', e, { execution_id: executionId })
      }
    }

    return executionId
  }
}
