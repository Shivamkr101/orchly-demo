/**
 * Prompt tracking's scheduler, every 15 minutes and one at a time: reads due prompts in pages,
 * applies each prompt's engines and the daily attempt ceiling, and sends one execute event per
 * prompt-model to the executor (executor.ts).
 */
import { inngest } from '../client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { canRunPlatform, entitledPlatforms } from '@/lib/entitlements/server';
import { utcDay } from '@/lib/dates/utc';
import { TRACKING } from './tracking-config';
import { isCloud } from '@/lib/edition';

export const promptTrackingOrchestrator = inngest.createFunction(
  {
    id: 'ai-visibility-enterprise-orchestrator',
    name: 'AI Visibility - Prompt Tracking Orchestrator',
    concurrency: { limit: 1 },
    retries: 3,
  },
  { cron: '*/15 * * * *' },
  async ({ step, logger }) => {
    const startTime = Date.now();
    const workerId = `orchestrator-${Date.now()}`;
    
    logger.info('Starting prompt tracking orchestrator', {
      workerId,
      timestamp: new Date().toISOString(),
    });

    // Locks left by executors that crashed mid-run.
    await step.run('cleanup-stale-locks', async () => {
      const { data: staleLocks, error: lockError } = await getSupabaseAdmin()
        .rpc('find_stale_ai_prompt_locks', { p_timeout_minutes: 10 });
      
      if (lockError) {
        logger.warn('Failed to check stale locks', { error: lockError });
        return { staleLocksFound: 0 };
      }
      
      if (staleLocks && staleLocks.length > 0) {
        logger.warn(`Found ${staleLocks.length} stale locks, clearing...`, {
          staleLocks: staleLocks.map((l) => ({ 
            promptId: l.prompt_id, 
            staleDurationMinutes: l.stale_duration_minutes 
          }))
        });
        
        const { data: clearedCount } = await getSupabaseAdmin()
          .rpc('clear_stale_ai_prompt_locks', { p_timeout_minutes: 10 });
        
        logger.info('Cleared stale locks', { count: clearedCount || 0 });
      }
      
      return { staleLocksFound: staleLocks?.length || 0 };
    });

    let totalScheduled = 0;
    // Held locked until the run ends, so later pages do not claim them again, then released as due.
    const waitingForSetup: string[] = [];
    let batchNumber = 1;
    const maxBatches = 20; // Safety: prevent infinite loops

    // Paginate through prompts using pessimistic locking
    while (batchNumber <= maxBatches) {
      const pageResult = await step.run(`claim-prompts-batch-${batchNumber}`, async () => {
        // FOR UPDATE SKIP LOCKED: a page another run holds is skipped, never waited on.
        const { data: prompts, error } = await getSupabaseAdmin()
          .rpc('claim_due_ai_prompts', {
            p_limit: TRACKING.ORCHESTRATOR_PAGE_SIZE,
            p_worker_id: workerId,
            p_lock_timeout_minutes: 10
          });

        if (error) {
          logger.error('Failed to claim prompts', { error, batchNumber });
          throw error;
        }

        return prompts || [];
      });

      if (pageResult.length === 0) {
        logger.info('No more prompts to process');
        break;
      }

      logger.info(`Processing batch ${batchNumber}`, {
        promptCount: pageResult.length,
        workerId,
      });

      const batch = await step.run(`create-events-batch-${batchNumber}`, async () => {
        const events: Array<{ name: string; id?: string; data: Record<string, unknown> }> = [];
        // Prompts asking for a platform this install cannot reach yet (no Bright Data key): they stay
        // due, so the first tick after the key is set runs them instead of the next day's.
        const awaitingSetup: string[] = [];
        const today = utcDay(); // YYYY-MM-DD
        let skippedCount = 0;

        /*
         * What each workspace is ENTITLED to, resolved once per batch.
         *
         * target_models is a preference, not a permission. It is written when a prompt is created
         * and never revisited, so a workspace that cancels, downgrades, or loses an add-on keeps
         * executing the platforms it had on the day the prompt was made — for as long as the prompt
         * exists. Without this check, 73 prompts across 6 canceled or never-subscribed orgs kept
         * scheduling Gemini, AI Mode and Claude.
         *
         * Checking here rather than trusting a sync job also means a downgrade takes effect on the
         * next cycle with nothing to run and nothing to remember to run.
         */
        /*
         * In parallel, not one after another. There is no batch form of this RPC, and rewriting its
         * plan + grants logic in TypeScript would be a second copy of an entitlement rule to keep in
         * step. A batch of 100 prompts spans a handful of workspaces, so this is a handful of
         * concurrent calls: ~one round trip instead of one per workspace.
         */
        const entitlementByWorkspace = new Map<string, string[]>();
        const batchWorkspaceIds = [...new Set(pageResult.map((p) => p.workspace_id).filter(Boolean))] as string[];
        await Promise.all(batchWorkspaceIds.map(async (wsId) => {
          entitlementByWorkspace.set(wsId, await entitledPlatforms(getSupabaseAdmin(), wsId));
        }));

        /*
         * Everything already run today, for the whole batch, in ONE query.
         *
         * One read per prompt-model inside the loop would be ~360 sequential round trips per batch at
         * ~320ms each, about two minutes of one step waiting. That pushes runs into 504s, and a 504
         * after a paid scrape is the retry that strands a prompt's lock.
         */
        /*
         * Two different questions:
         *
         *   succeededToday  has this prompt-model already produced DATA today? If so there is
         *                   nothing to buy and we skip it. This is the cost guard.
         *   attemptsToday   how many times have we tried today, successfully or not? This is the
         *                   ceiling, so a prompt that cannot succeed stops rather than retrying
         *                   every 15 minutes.
         *
         * Attempted is not succeeded. If a failed attempt counted as "already ran today", one
         * expired credential at midnight would claim the whole day's slots: every prompt fails in
         * the first hours and none can be retried once the credential is fixed.
         */
        const succeededToday = new Set<string>();
        const attemptsToday = new Map<string, number>();
        {
          const promptIds = pageResult.map((p) => p.prompt_id);
          const { data: ranToday, error: ranTodayError } = await getSupabaseAdmin()
            .from('ai_prompt_executions')
            .select('prompt_id, model, status, failure_category, error_message')
            .in('prompt_id', promptIds)
            .gte('executed_at', `${today}T00:00:00Z`);
          if (ranTodayError) {
            // Fail loudly: silently treating everything as "not run today" re-buys a whole day of
            // scrapes across every workspace.
            throw new Error(`Failed to read today's executions: ${ranTodayError.message}`);
          }
          for (const r of ranToday || []) {
            const key = `${r.prompt_id}:${r.model}`;
            if (r.status === 'completed') {
              succeededToday.add(key);
              attemptsToday.set(key, (attemptsToday.get(key) ?? 0) + 1);
              continue;
            }
            /*
             * A failure only counts against the ceiling if it says something about THIS prompt.
             *
             * The ceiling exists to stop spending on work that cannot succeed. A platform
             * credential failure is not that: it is our fault, it is identical for every customer,
             * and it will be fixed by rotating a key rather than by leaving the prompt alone.
             * Counted, an outage would use up a new workspace's attempts on 401s before it had
             * returned a single row.
             *
             * Both signals are checked because neither is trustworthy alone: `failure_category` is
             * the column built for this but is often unset, while the message is reliable but is a
             * string we do not own. Missing an auth failure here costs
             * a customer their day; miscounting one the other way costs at most a few extra
             * attempts, so the check leans deliberately towards not counting.
             */
            const message = String(r.error_message ?? '');
            const isPlatformAuthFailure = r.failure_category === 'authorization'
              || /\b401\b|token expired|unauthorized/i.test(message);
            if (isPlatformAuthFailure) continue;

            attemptsToday.set(key, (attemptsToday.get(key) ?? 0) + 1);
          }
        }

        for (const prompt of pageResult) {
          // The prompt's chosen platforms, narrowed to what the workspace may run and the install can reach.
          const entitled = entitlementByWorkspace.get(prompt.workspace_id) ?? [];
          const requested: string[] = prompt.target_models || TRACKING.DEFAULT_MODELS;
          const models = requested.filter((m: string) => (!entitled.length || entitled.includes(m)) && canRunPlatform(m));
          // Claude without an Anthropic-serving provider is the install's choice, not a key still to come.
          if (!isCloud && requested.some((m: string) => m !== 'claude' && !canRunPlatform(m))) awaitingSetup.push(prompt.prompt_id);
          if (models.length < requested.length) {
            logger.info('Dropped platforms the workspace or install cannot run', {
              promptId: prompt.prompt_id,
              dropped: requested.filter((m: string) => !models.includes(m)),
            });
          }

          for (const model of models) {
            const pmKey = `${prompt.prompt_id}:${model}`;
            const attempts = attemptsToday.get(pmKey) ?? 0;

            // Already has data for today: nothing to buy.
            if (succeededToday.has(pmKey)) {
              skippedCount++;
              logger.info('Skipping duplicate execution (orchestrator-level)', {
                promptId: prompt.prompt_id,
                model,
                reason: 'Already succeeded today',
              });
              continue;
            }

            // Tried enough for one day. Reported at warn, because a prompt burning its whole daily
            // allowance without producing data is the shape of an outage and should be visible
            // rather than buried among the ordinary skips.
            if (attempts >= TRACKING.MAX_ATTEMPTS_PER_DAY) {
              skippedCount++;
              logger.warn('Daily attempt ceiling reached, not retrying today', {
                promptId: prompt.prompt_id,
                model,
                attempts,
                ceiling: TRACKING.MAX_ATTEMPTS_PER_DAY,
              });
              continue;
            }

            // Not executed today, create event
            events.push({
              name: 'ai-visibility/execute-single-v2',
              data: {
                promptId: prompt.prompt_id,
                topicId: prompt.topic_id,
                model,
                workspaceId: prompt.workspace_id,
                promptText: prompt.prompt_text,
                country: prompt.country || 'US',
                primaryBrandDomain: prompt.primary_brand_domain,
                priority: prompt.priority || 5,
                scheduledAt: new Date().toISOString(),
              },
              /*
               * Idempotency key: prompt-model-day-ATTEMPT.
               *
               * The attempt ordinal is what makes a retry possible at all. Without it the key was
               * burned by the first dispatch of the day, so once an attempt failed, Inngest dropped
               * every later event for that prompt-model until midnight — a second lock on the same
               * door as the `status`-blind query above, and the reason fixing the credential did not
               * bring the day back on its own.
               *
               * It is still idempotent where it matters: the ordinal only moves when a new execution
               * row exists, so two orchestrator ticks that see the same history build the same key
               * and Inngest collapses them.
               */
              id: `prompt-${prompt.prompt_id}-${model}-${today}-a${attempts}`,
            });
          }
        }

        if (skippedCount > 0) {
          logger.info(`Batch ${batchNumber} filtering results`, {
            promptsChecked: pageResult.length,
            eventsCreated: events.length,
            skippedDuplicates: skippedCount,
          });
        }

        return { events, awaitingSetup };
      });

      const { events, awaitingSetup } = batch;
      waitingForSetup.push(...awaitingSetup);

      // Send events in batches to avoid overwhelming Inngest
      const EVENT_BATCH_SIZE = 100;
      for (let i = 0; i < events.length; i += EVENT_BATCH_SIZE) {
        const eventBatch = events.slice(i, i + EVENT_BATCH_SIZE);
        await step.sendEvent(`send-events-batch-${batchNumber}-${i}`, eventBatch);
        totalScheduled += eventBatch.length;
      }

      /*
       * Release EVERY prompt this batch claimed, once its events are on their way.
       *
       * Releasing only prompts with nothing left to schedule would keep a prompt locked until every
       * one of its platforms succeeded, so one permanently broken platform would freeze the
       * prompt's schedule outright. A dead platform must cost you that platform's data, not your
       * entire tracking schedule.
       *
       * Releasing here rather than in the executor also covers the case where no executor ever runs
       * at all: Inngest de-duplicates by the prompt-model-day event id, so a re-dispatch after a
       * stale-lock reclaim is silently dropped and nothing would otherwise clear the lock.
       *
       * Deliberate trade-off: a model that fails today is retried tomorrow, not later today.
       * Inngest already retries three times within the run, so same-day recovery is not lost,
       * and an unattended queue that grows forever is far worse than a missed platform-day.
       */
      await step.run(`release-claimed-batch-${batchNumber}`, async () => {
        const waiting = new Set(awaitingSetup);
        const claimedPromptIds = pageResult.map((p) => p.prompt_id).filter((id) => !waiting.has(id));
        if (!claimedPromptIds.length) return { released: 0 };
        const { data, error } = await getSupabaseAdmin().rpc('release_ai_prompt_locks', {
          p_prompt_ids: claimedPromptIds,
          p_success: true,
        });
        // Throw, don't warn: an unreleased lock is the exact failure this whole function exists to
        // avoid, and a swallowed error here would hide it.
        if (error) throw new Error(`release_ai_prompt_locks failed for batch ${batchNumber}: ${error.message}`);
        return { released: data ?? claimedPromptIds.length };
      });

      logger.info(`Scheduled ${events.length} executions from batch ${batchNumber}`);

      batchNumber++;
    }

    /*
     * Prompts that asked for a platform this install cannot reach yet (no Bright Data key), released
     * as not run: the lock clears and next_run_at stays due, so the first tick after the key is set
     * runs them rather than the next day's. Orchly Cloud has every key and never gets here; on an
     * install without one, each tick re-claims them for the price of a read, not a scrape.
     */
    if (waitingForSetup.length) {
      await step.run('release-awaiting-setup', async () => {
        const { error } = await getSupabaseAdmin().rpc('release_ai_prompt_locks', {
          p_prompt_ids: waitingForSetup,
          p_success: false,
        });
        if (error) throw new Error(`release_ai_prompt_locks failed for prompts awaiting setup: ${error.message}`);
        return { released: waitingForSetup.length };
      });
    }

    const elapsedTime = Date.now() - startTime;

    logger.info('Prompt tracking orchestrator completed', {
      batches: batchNumber - 1,
      totalScheduled,
      elapsedTimeSeconds: Math.round(elapsedTime / 1000),
      workerId,
    });

    return {
      batches: batchNumber - 1,
      totalScheduled,
      elapsedTimeMs: elapsedTime,
      status: 'completed',
      workerId,
    };
  }
);
