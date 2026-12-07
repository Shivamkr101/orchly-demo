/**
 * Perception, in the background (docs/features/perception.md): schedule, setup, a weekly run that
 * plans its ledger (prompt x platform), and one answer bought per ledger row. Spreading workspaces
 * over the week (scan_day) keeps the scrape load flat, and the ledger's unique key (prompt, platform,
 * week) means a re-sent run can never buy the same answer twice.
 */
import { inngest } from '@/inngest/client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { filterTrackableWorkspaces, isWorkspaceTrackable } from '@/lib/workspace/tracking';
import { generatePerceptionPrompts } from '@/lib/perception/generate';
import { ensureSettings } from '@/lib/perception/context';
import { planRun, scrapeAnswer, analyseAnswer, markFailed } from '@/lib/perception/run';
import { weekOf } from '@/lib/perception/normalize';

/** Hour (UTC) a workspace's weekly run starts on its scan day. */
const RUN_HOUR_UTC = 5;

export const perceptionSchedule = inngest.createFunction(
  { id: 'perception-schedule', name: 'Perception (hourly check)', concurrency: { limit: 1 } },
  { cron: 'TZ=UTC 20 * * * *' },
  async ({ step }) => {
    const db = getSupabaseAdmin();
    const due = await step.run('find-due', async () => {
      const { data: owns } = await db.from('workspace_brands').select('workspace_id').eq('kind', 'own').eq('is_active', true).limit(20000);
      const withBrand = [...new Set(((owns ?? []) as { workspace_id: string }[]).map((r) => r.workspace_id))];
      const live = await filterTrackableWorkspaces(db, withBrand);
      if (!live.length) return { setup: [] as string[], run: [] as string[] };

      const { data: settings } = await db.from('perception_settings').select('workspace_id, enabled, scan_day, last_run_week, generated_at').in('workspace_id', live);
      const byWs = new Map(((settings ?? []) as any[]).map((s) => [s.workspace_id, s]));
      const now = new Date();
      const today = (now.getUTCDay() + 6) % 7;
      const week = weekOf(now);

      const setup: string[] = [];
      const run: string[] = [];
      for (const ws of live) {
        const s = byWs.get(ws);
        if (!s || !s.generated_at) { setup.push(ws); continue; }
        if (!s.enabled || s.last_run_week === week) continue;
        // Past its scan day this week (or on it, after the run hour): catch up rather than skip a week.
        if (today > s.scan_day || (today === s.scan_day && now.getUTCHours() >= RUN_HOUR_UTC)) run.push(ws);
      }
      return { setup, run };
    });

    const week = weekOf(new Date());
    const events = [
      ...due.setup.map((workspaceId) => ({ name: 'perception/setup' as const, data: { workspaceId }, id: `perception-setup-${workspaceId}` })),
      ...due.run.map((workspaceId) => ({ name: 'perception/run' as const, data: { workspaceId }, id: `perception-run-${workspaceId}-${week}` })),
    ];
    for (let i = 0; i < events.length; i += 100) await step.sendEvent(`fan-out-${i}`, events.slice(i, i + 100));
    return { setup: due.setup.length, run: due.run.length };
  },
);

export const perceptionSetup = inngest.createFunction(
  {
    id: 'perception-setup',
    name: 'Perception (set up a workspace)',
    concurrency: [{ limit: 3 }, { key: 'event.data.workspaceId', limit: 1 }],
    retries: 2,
  },
  { event: 'perception/setup' },
  async ({ event, step }) => {
    const { workspaceId, replace, waitForBrain } = event.data as { workspaceId: string; replace?: boolean; waitForBrain?: boolean };
    const db = getSupabaseAdmin();

    // From onboarding: Brand Brain is reading the website at the same moment. Fact questions are
    // written from its facts, so give it up to 15 minutes, unless facts are already there.
    if (waitForBrain) {
      const hasFacts = await step.run('has-facts', async () => {
        const { count } = await db.from('brain_items').select('id', { count: 'exact', head: true })
          .eq('workspace_id', workspaceId).eq('kind', 'fact').eq('status', 'active');
        return (count ?? 0) > 0;
      });
      if (!hasFacts) await step.waitForEvent('brain-ready', { event: 'brain/setup.completed', timeout: '15m', match: 'data.workspaceId' });
    }

    const result = await step.run('generate', async () => {
      if (!(await isWorkspaceTrackable(db, workspaceId))) return { skipped: 'paused' as const };
      await ensureSettings(db, workspaceId);
      const { count } = await db.from('perception_prompts').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId);
      if ((count ?? 0) > 0 && !replace) {
        await db.from('perception_settings').update({ generated_at: new Date().toISOString() }).eq('workspace_id', workspaceId).is('generated_at', null);
        return { created: 0 };
      }
      return generatePerceptionPrompts(db, workspaceId, { replace });
    });
    if ('skipped' in result) return result;
    await step.sendEvent('run', { name: 'perception/run', data: { workspaceId }, id: `perception-run-${workspaceId}-${weekOf(new Date())}` });
    return result;
  },
);

export const perceptionRun = inngest.createFunction(
  {
    id: 'perception-run',
    name: 'Perception (weekly run)',
    concurrency: [{ limit: 3 }, { key: 'event.data.workspaceId', limit: 1 }],
    retries: 2,
  },
  { event: 'perception/run' },
  async ({ event, step }) => {
    const { workspaceId } = event.data as { workspaceId: string };
    const db = getSupabaseAdmin();
    const plan = await step.run('plan', async () => {
      if (!(await isWorkspaceTrackable(db, workspaceId))) return null;
      return planRun(db, workspaceId);
    });
    if (!plan?.answers.length) return { answers: 0 };
    const events = plan.answers.map((a) => ({
      name: 'perception/answer' as const,
      data: { answerId: a.id, workspaceId },
      id: `perception-answer-${a.id}`,
    }));
    for (let i = 0; i < events.length; i += 100) await step.sendEvent(`fan-out-${i}`, events.slice(i, i + 100));
    return { week: plan.week, answers: plan.answers.length };
  },
);

export const perceptionAnswer = inngest.createFunction(
  {
    id: 'perception-answer',
    name: 'Perception (one answer)',
    // 5 is the Inngest plan's cap (a higher limit fails the whole app sync). Two per workspace keeps
    // one big workspace from holding every slot, and keeps its term grouping mostly sequential.
    concurrency: [{ limit: 5 }, { key: 'event.data.workspaceId', limit: 2 }],
    retries: 2,
    onFailure: async ({ event, error }) => {
      const answerId = (event.data.event.data as { answerId: string }).answerId;
      await markFailed(getSupabaseAdmin(), answerId, error.message ?? 'failed');
    },
  },
  { event: 'perception/answer' },
  async ({ event, step }) => {
    const { answerId } = event.data as { answerId: string };
    const db = getSupabaseAdmin();
    // The scrape is memoised by its step: a failure in analysis retries analysis only, and never
    // buys the same answer again.
    const scraped = await step.run('scrape', () => scrapeAnswer(db, answerId));
    if (scraped.status !== 'scraped') return { status: scraped.status };
    const analysed = await step.run('analyse', () => analyseAnswer(db, answerId, scraped));
    return { status: 'done', ...analysed };
  },
);
