/**
 * Brand Brain background work: drafting facts from new files, the first fill of a workspace, and a
 * monthly re-read of each site's key pages (only pages whose text changed; see lib/brain/website.ts),
 * and a nightly pass that embeds anything stored without a vector.
 * One workspace at a time per job, so two sources landing together cannot both add the same fact.
 */
import { inngest } from './client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { filterTrackableWorkspaces } from '@/lib/workspace/tracking';
import { learnFromFile } from '@/lib/brain/learn';
import { fillBrain, fillProfile, indexKeyPages, loadProfile } from '@/lib/brain/onboard';
import { readWebsite } from '@/lib/brain/website';
import { embedMissing } from '@/lib/brain/embed-sweep';

const PER_WORKSPACE = { key: 'event.data.workspaceId', limit: 1 };

const brainFileAdded = inngest.createFunction(
  { id: 'brain-file-added', concurrency: [PER_WORKSPACE, { limit: 5 }], retries: 2 },
  { event: 'brain/file.added' },
  async ({ event, step }) => {
    const { workspaceId, fileId } = event.data as { workspaceId: string; fileId: string };
    return step.run('draft', () => learnFromFile(getSupabaseAdmin(), workspaceId, fileId));
  },
);

/**
 * A workspace's first fill, from onboarding (the moment the website is known) or a backfill. Three
 * steps so a failure retries only its own part: the site's key pages, then the profile nobody has
 * written yet, then the items (lib/brain/onboard.ts). Sent twice, it runs once at a time and adds
 * nothing it already has.
 */
const brainSetup = inngest.createFunction(
  { id: 'brain-setup', concurrency: [PER_WORKSPACE, { limit: 5 }], retries: 2 },
  { event: 'brain/setup' },
  async ({ event, step }) => {
    const { workspaceId } = event.data as { workspaceId: string };
    const url = await step.run('profile-url', async () => (await loadProfile(getSupabaseAdmin(), workspaceId))?.brand_url ?? null);
    // Whatever happens, say setup is over: perception setup waits on this for its fact questions.
    const done = () => step.sendEvent('completed', { name: 'brain/setup.completed', data: { workspaceId } });
    if (!url) { await done(); return { skipped: 'no website' }; }
    const pages = await step.run('pages', () => indexKeyPages(getSupabaseAdmin(), workspaceId, url));
    const profile = await step.run('profile', () => fillProfile(getSupabaseAdmin(), workspaceId, pages.branding));
    const brain = await step.run('brain', () => fillBrain(getSupabaseAdmin(), workspaceId, profile.filled.includes('about_the_brand')));
    await done();
    return { pages: pages.pages, profileFilled: profile.filled, items: brain };
  },
);

const brainWebsiteRead = inngest.createFunction(
  { id: 'brain-website-read', concurrency: [PER_WORKSPACE, { limit: 5 }], retries: 1 },
  { event: 'brain/website.read' },
  async ({ event, step }) => {
    const { workspaceId, force } = event.data as { workspaceId: string; force?: boolean };
    return step.run('read', () => readWebsite(getSupabaseAdmin(), { workspaceId, force: !!force }));
  },
);

/** First of the month: every paying workspace's key pages, re-read where they changed. */
const brainWebsiteCron = inngest.createFunction(
  { id: 'brain-website-cron' },
  { cron: '0 5 1 * *' },
  async ({ step }) => {
    const db = getSupabaseAdmin();
    const workspaces = await step.run('workspaces', async () => {
      const { data } = await db.from('brand_profiles').select('workspace_id').not('brand_url', 'is', null);
      return filterTrackableWorkspaces(db, ((data ?? []) as { workspace_id: string }[]).map((r) => r.workspace_id));
    });
    if (workspaces.length) {
      await step.sendEvent('fan-out', workspaces.map((workspaceId) => ({ name: 'brain/website.read', data: { workspaceId } })));
    }
    return { workspaces: workspaces.length };
  },
);

/** Nightly: embed anything saved without a vector, so search and the duplicate check see it. */
const brainEmbedSweep = inngest.createFunction(
  { id: 'brain-embed-sweep', concurrency: { limit: 1 } },
  { cron: '30 3 * * *' },
  async ({ step }) => step.run('embed', () => embedMissing(getSupabaseAdmin())),
);

export const BRAND_BRAIN_FUNCTIONS = [brainFileAdded, brainSetup, brainWebsiteRead, brainWebsiteCron, brainEmbedSweep];
