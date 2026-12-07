/**
 * Prompt tracking's executor: one prompt on one engine. Holds the prompt's lock, buys the scrape only
 * past the cost guards (one row a day, the daily budget, the engine's circuit), waits for Bright Data
 * between steps rather than inside one, and releases the lock or dead-letters the prompt at the end.
 */
import { inngest } from '../client';
import { captureServerError } from '@/lib/observability/capture-error';
import { VisibilityTrackingService } from '@/lib/ai-visibility';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { isBrightdataBudgetExhausted } from '@/lib/brightdata/daily-budget';
import { checkEngineCircuit, countsAgainstEngine, recordEngineOutcome } from '@/lib/ai-visibility/engine-circuit';
import { snapshotPollDelays, SNAPSHOT_MAX_WAIT_S } from '@/lib/ai-visibility/snapshot-schedule';
import { SNAPSHOT_READY_EVENT, snapshotReadyCondition } from '@/lib/brightdata/snapshot-webhook';
import { utcDay } from '@/lib/dates/utc';
import { TRACKING } from './tracking-config';
import { log } from '@/lib/log';

const trackingLog = log.child({ route: 'prompt-tracking' });

function categorizeError(error: Error): string {
  const message = error.message.toLowerCase();
  
  if (message.includes('timeout') || message.includes('timed out')) {
    return 'timeout';
  }
  if (message.includes('rate limit') || message.includes('429') || message.includes('too many')) {
    return 'rate_limit';
  }
  if (message.includes('network') || message.includes('fetch') || message.includes('econnrefused')) {
    return 'network';
  }
  if (message.includes('invalid') || message.includes('validation') || message.includes('400')) {
    return 'validation';
  }
  if (message.includes('auth') || message.includes('401') || message.includes('403')) {
    return 'authorization';
  }
  
  return 'unknown';
}

/**
 * Has this prompt-model already produced a row today (completed, failed or pending)?
 *
 * The cost guard in front of every purchase. It is called INSIDE the step that buys the scrape, and
 * that placement is the point. Inngest memoises a step only once it succeeds, so while the buying
 * step is still failing and retrying, every retry re-runs this read and sees the row an earlier
 * attempt already wrote (the 504-after-a-paid-scrape case). Once the step has succeeded it is never
 * re-run, so a later replay of the function cannot mistake this run's own row for a duplicate.
 *
 * Not inline at the top of the handler: Inngest replays the handler from the top for every step, so
 * the read would also run after this run's own scrape landed, find that row and take the duplicate
 * exit, skipping release-lock-success and the brand-mention trigger. Not in a step of its own
 * either: that would be memoised as "not a duplicate" on its first attempt and never re-read.
 */
async function hasExecutionToday(
  promptId: string,
  model: string,
  failClosed: boolean,
  logger: { warn: (message: string, fields?: Record<string, unknown>) => void },
): Promise<boolean> {
  const today = utcDay();
  const { data, error } = await getSupabaseAdmin()
    .from('ai_prompt_executions')
    .select('id')
    .eq('prompt_id', promptId)
    .eq('model', model)
    .gte('executed_at', `${today}T00:00:00Z`)
    .limit(1);
  if (error) {
    // Fail closed on retries: without a readable guard, retrying re-buys the scrape.
    // The first attempt still proceeds so a transient DB blip can't drop the day's data.
    logger.warn('Duplicate check failed', { error, failClosed });
    return failClosed;
  }
  return !!data && data.length > 0;
}

type ScrapeGate =
  | { allowed: true; probe: boolean }
  | { allowed: false; category: 'circuit_open' | 'budget_exhausted'; message: string };

/**
 * Should this scrape be bought at all? Asked before anything reaches Bright Data.
 *
 *   budget   the platform-wide daily record ceiling (lib/brightdata/daily-budget.ts). Claude is
 *            answered through AI Gateway, not Bright Data, so it is never held back by it.
 *   circuit  the engine's breaker (lib/ai-visibility/engine-circuit.ts): an engine failing for
 *            everyone is skipped for a cooldown instead of being paid to fail again.
 *
 * A refusal is written down as a failed execution with its own failure_category, so the day shows
 * why it is missing and the orchestrator's attempt ceiling still sees it.
 */
async function scrapeGate(model: string): Promise<ScrapeGate> {
  if (model !== 'claude' && await isBrightdataBudgetExhausted()) {
    return {
      allowed: false,
      category: 'budget_exhausted',
      message: `Skipped: Bright Data daily record budget exhausted; ${model} not sent to Bright Data`,
    };
  }
  const circuit = await checkEngineCircuit(model);
  if (!circuit.allowed) {
    return {
      allowed: false,
      category: 'circuit_open',
      message: `Skipped: ${model} circuit open after ${circuit.failures} consecutive failures (${circuit.reason}); not sent to Bright Data`,
    };
  }
  return circuit;
}

export const promptExecutor = inngest.createFunction(
  {
    id: 'ai-visibility-single-executor-v2',
    name: 'AI Visibility - Prompt Executor',
    /*
     * Two limits, as agent runs have. The global one is the account's whole allowance. The keyed one
     * is fairness: without it the orchestrator's queue is FIFO across workspaces, so one workspace
     * with a thousand prompts takes every slot and a new signup waits hours for its first result.
     * Both count EXECUTING steps only; a run asleep between snapshot looks holds neither.
     */
    concurrency: [
      { limit: TRACKING.SINGLE_EXECUTOR_CONCURRENCY },
      { key: 'event.data.workspaceId', limit: TRACKING.PER_WORKSPACE_EXECUTOR_CONCURRENCY },
    ],
    retries: 3,
    onFailure: async ({ error, event, step }) => {
      // After the last retry: into the dead-letter queue, so the attempt is not lost.
      const { promptId, model, workspaceId, topicId, promptText, country } = event.data.event.data;
      
      try {
        await getSupabaseAdmin().from('ai_prompt_execution_dlq').insert({
          prompt_id: promptId,
          topic_id: topicId,
          workspace_id: workspaceId,
          model,
          prompt_text: promptText,
          country: country || 'US',
          failure_reason: error.message,
          failure_category: categorizeError(error),
          error_message: error.message,
          stack_trace: error.stack,
          retry_attempts: 3,
          inngest_event_id: event.data.event.id,
          inngest_run_id: event.data.event.ts != null ? String(event.data.event.ts) : null,
          original_event_data: event.data.event.data,
        });
        
        trackingLog.info('Added failed execution to DLQ', { workspace_id: workspaceId, prompt_id: promptId, model });
      } catch (dlqError) {
        trackingLog.warn('Failed to add to DLQ', { err: dlqError, workspace_id: workspaceId, prompt_id: promptId, model });
        // The run already reports its own failure (Inngest middleware); this one loses the retry record.
        await captureServerError(dlqError, { source: 'prompt-tracking', action: 'dlq-insert', workspaceId, prompt_id: promptId, model });
      }
    },
  },
  { event: 'ai-visibility/execute-single-v2' },
  async ({ event, step, attempt, logger }) => {
    const { promptId, topicId, model, workspaceId, promptText, country, primaryBrandDomain, priority, force } = event.data;
    const startTime = Date.now();
    const params = {
      promptId,
      topicId,
      model,
      organizationId: '',
      workspaceId,
      promptText,
      country: country || 'US',
      primaryBrandDomain,
    };

    logger.info('Executing single prompt', {
      promptId,
      model,
      country,
      priority,
      force: force || false,
    });

    const releaseLock = (id: string, success: boolean, message: string | null) =>
      step.run(id, async () => {
        const { error } = await getSupabaseAdmin().rpc('release_ai_prompt_lock', {
          p_prompt_id: promptId,
          p_success: success,
          p_error_message: message ?? undefined,
        });
        // Throw rather than warn: an unreleased lock freezes this prompt's schedule, and a warning
        // is easy to miss. Inngest retries the step.
        if (error) throw new Error(`release_ai_prompt_lock failed for ${promptId}: ${error.message}`);
      });

    try {
      /*
       * Start the scrape. The only step that buys anything, so the duplicate guard and the gate live
       * inside it (see hasExecutionToday for why inside). Bright Data either answers within its
       * synchronous request (stored here, as before) or queues a snapshot we collect below.
       */
      const started = await step.run('start-scrape', async () => {
        // A manual run (force) is meant to run again today.
        if (!force && await hasExecutionToday(promptId, model, attempt > 1, logger)) {
          return { status: 'duplicate' as const };
        }

        const gate = await scrapeGate(model);
        if (!gate.allowed) {
          const { error } = await getSupabaseAdmin().from('ai_prompt_executions').insert({
            workspace_id: workspaceId,
            topic_id: topicId,
            prompt_id: promptId,
            prompt_text: promptText,
            model,
            country: country || 'US',
            status: 'failed',
            error_message: gate.message,
            failure_category: gate.category,
            retry_attempt: attempt,
            inngest_event_id: event.id,
            executed_at: new Date().toISOString(),
          });
          // Throw so the step retries: without the row, a later dispatch today would not know why
          // the day is empty, and the guard above would not stop this run from being repeated.
          if (error) throw new Error(`Failed to record skipped execution: ${error.message}`);
          return { status: 'skipped' as const, category: gate.category, message: gate.message };
        }

        try {
          const result = await new VisibilityTrackingService(getSupabaseAdmin()).startPrompt(params);
          if (result.status === 'completed') await recordEngineOutcome(model, true);
          return result;
        } catch (error) {
          if (countsAgainstEngine(error)) await recordEngineOutcome(model, false);
          throw error;
        }
      });

      if (started.status === 'duplicate') {
        logger.info('Skipping duplicate execution', { promptId, model });
        /*
         * Release before returning. This branch is the normal path for a retry whose earlier attempt
         * already did the paid scrape and wrote the row, then lost the response (for example a 504
         * on a slow model).
         *
         * Without the release, processing_at stays set and next_run_at stays in the past: the prompt
         * is re-claimed every cycle but never runs, fails or advances, so it holds the head of the
         * due queue and every other workspace's prompts wait behind it.
         *
         * Released as a success because the day's work did happen: the row exists, which is what
         * this branch just detected.
         */
        await releaseLock('release-lock-duplicate', true, null);
        return { skipped: true, reason: 'already-executed-today', promptId, model };
      }

      if (started.status === 'skipped') {
        logger.warn('Scrape skipped before reaching Bright Data', { promptId, model, category: started.category });
        // Released as a failure: next_run_at stays where the orchestrator put it.
        await releaseLock('release-lock-skipped', false, started.message);
        return { skipped: true, reason: started.category, promptId, model };
      }

      let completed: { executionId: string; brandMentioned: boolean } | null =
        started.status === 'completed' ? started : null;

      if (started.status === 'pending') {
        /*
         * Collect the queued snapshot without holding a concurrency slot while Bright Data works.
         *
         * Webhook (started.awaitWebhook): one step.waitForEvent until Bright Data reports the
         * snapshot done (src/lib/brightdata/snapshot-webhook.ts), then look. A delivered snapshot
         * normally lands on the first look; two short follow-ups cover a download that lags the
         * delivery. No delivery within SNAPSHOT_MAX_WAIT_S (webhook down, or the event landed
         * before this wait began) gets one last look, so a lost webhook only delays a result.
         * About 5 Inngest executions per run, against ~10 on average (up to ~44) for polling.
         *
         * Polled (no webhook configured, or a run started before it was): sleep, look once,
         * repeat. Each look is its own step and each wait a step.sleep, and Inngest bills both.
         * Step ids differ between the two paths so a run started on one never replays the other.
         */
        let delays: number[];
        let stepPrefix: string;
        let waitedS: number;
        if (started.awaitWebhook) {
          const delivered = await step.waitForEvent('wait-snapshot-delivered', {
            event: SNAPSHOT_READY_EVENT,
            timeout: `${SNAPSHOT_MAX_WAIT_S}s`,
            if: snapshotReadyCondition(started.snapshotId),
          });
          delays = delivered ? [0, 30, 60] : [0];
          stepPrefix = 'delivered';
          waitedS = delivered ? 90 : SNAPSHOT_MAX_WAIT_S;
        } else {
          delays = snapshotPollDelays();
          stepPrefix = 'snapshot';
          waitedS = delays.reduce((a, b) => a + b, 0);
        }
        let lastDetail = 'no look completed';
        for (let i = 0; i < delays.length && !completed; i++) {
          if (delays[i] > 0) await step.sleep(`wait-${stepPrefix}-${i}`, `${delays[i]}s`);
          const look = await step.run(`collect-${stepPrefix}-${i}`, async () => {
            // A retry of this step may follow a store that landed before the step failed. The
            // snapshot itself is free to re-read; storing its answer twice is not.
            if (attempt > 0 && await hasExecutionToday(promptId, model, true, logger)) {
              return { status: 'duplicate' as const };
            }
            const result = await new VisibilityTrackingService(getSupabaseAdmin())
              .collectSnapshot(params, started.snapshotId, started.startedAt);
            if (result.status === 'completed') await recordEngineOutcome(model, true);
            return result;
          });
          if (look.status === 'duplicate') {
            await releaseLock('release-lock-duplicate', true, null);
            return { skipped: true, reason: 'already-executed-today', promptId, model };
          }
          if (look.status === 'completed') completed = look;
          else lastDetail = look.detail;
        }

        if (!completed) {
          // Same wording as the inline poll's timeout, so failure reporting that groups by message
          // keeps counting these together.
          const message = `Brightdata execution failed: Snapshot polling failed: Snapshot polling timeout after ${waitedS * 1000}ms (${lastDetail})`;
          await step.run('record-snapshot-timeout', async () => {
            if (await hasExecutionToday(promptId, model, true, logger)) return;
            await new VisibilityTrackingService(getSupabaseAdmin()).storeFailedExecution(params, message);
            await recordEngineOutcome(model, false);
          });
          /*
           * Returned, not thrown. A retry could not help: it would find the failed row just written
           * and take the duplicate exit, which is also what happened to every inline timeout before
           * (they never reached the DLQ either). The failed row is the record; the lock goes back as
           * a failure so next_run_at is left where the orchestrator set it.
           */
          await releaseLock('release-lock-timeout', false, message);
          logger.warn('⏰ Snapshot never became ready', { promptId, model, snapshotId: started.snapshotId, waitedS, lastDetail });
          return { success: false, reason: 'snapshot-timeout', promptId, model, snapshotId: started.snapshotId };
        }
      }

      if (!completed) throw new Error(`Unexpected start-scrape status for ${promptId}/${model}`);
      const result = completed;

      // Success: release the lock and schedule the next run.
      await releaseLock('release-lock-success', true, null);

      const elapsedTime = Date.now() - startTime;

      logger.info('Execution successful', {
        promptId,
        model,
        executionId: result.executionId,
        attempt,
        elapsedMs: elapsedTime,
      });

      /*
       * No per-execution brand-mention event from here: one per execution would add ~1,500 runs a
       * day competing for the same five slots this function needs. Citation
       * pages are scanned by the daily per-workspace fan-out in brand-mention-processor.ts instead.
       */

      return {
        success: true,
        executionId: result.executionId,
        visibilityScore: result.brandMentioned ? 100 : 0,
        brandMentioned: result.brandMentioned,
        elapsedMs: elapsedTime,
        attempt,
      };

      } catch (caught) {
        const error = caught instanceof Error ? caught : new Error(String(caught));
        // Bright Data returned a snapshot id but the answer is not ready: not a failure of the prompt.
        const isSnapshotInProgress = error.message?.toLowerCase().includes('snapshot still in progress') ||
                                     error.message?.toLowerCase().includes('still in progress');
        
        if (isSnapshotInProgress) {
          logger.warn('Snapshot still in progress - not saving as failed', {
            error: error.message,
            promptId,
            model,
            attempt,
          });
          /*
           * Still no execution row (a later attempt or the poller may yet land one), but the lock
           * must go. Without this, a model that always ends here leaves its prompt locked with no
           * trace anywhere: no execution row, no failure row, consecutive_failures stuck at 0.
           *
           * Released as a failure, so next_run_at is left alone and the prompt is retried rather
           * than counted as done.
           */
          await step.run(`release-lock-snapshot-pending-${attempt}`, async () => {
            const { error: releaseError } = await getSupabaseAdmin().rpc('release_ai_prompt_lock', {
              p_prompt_id: promptId,
              p_success: false,
              p_error_message: `snapshot still in progress: ${error.message}`,
            });
            if (releaseError) logger.error('Failed to release lock on pending snapshot', { promptId, releaseError });
          });
          // Don't save as failed - just re-throw for retry
          throw error;
        }
        
        logger.error('Execution failed', {
          error: error.message,
          promptId,
          model,
        attempt,
        category: categorizeError(error),
        });

      // Store failed execution with proper categorization (only if not snapshot in progress)
      await step.run('store-failure', async () => {
        try {
          await getSupabaseAdmin()
            .from('ai_prompt_executions')
            .insert({
              workspace_id: workspaceId,
              topic_id: topicId,
              prompt_id: promptId,
              prompt_text: promptText,
              model,
              country: country || 'US',
              status: 'failed',
              error_message: error.message,
              failure_category: categorizeError(error),
              retry_attempt: attempt - 1, // 0-indexed
              inngest_event_id: event.id,
              inngest_run_id: event.ts != null ? String(event.ts) : null,
              executed_at: new Date().toISOString(),
            });
        } catch (err) {
          logger.error('Failed to store error', { error: err });
        }
      });

      // Failure: release the lock; the database backs the next run off exponentially.
      await step.run('release-lock-failure', async () => {
        const { error: releaseError } = await getSupabaseAdmin().rpc('release_ai_prompt_lock', {
          p_prompt_id: promptId,
          p_success: false,
          p_error_message: error.message,
        });
        // Logged, not thrown: we are already on the failure path, and throwing here would mask the
        // original error. An unreleased lock still self-heals via the stale-lock timeout.
        if (releaseError) logger.error('Failed to release lock after failure', { promptId, releaseError });
      });

      logger.warn('⏰ Lock released, retry scheduled with exponential backoff', {
      promptId,
        attempt,
    });

      // Re-throw for Inngest retry (will trigger onFailure on final attempt)
      throw error;
    }
  }
);
