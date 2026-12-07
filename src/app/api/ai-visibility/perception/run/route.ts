import { route } from '@/lib/route';
import { envelope } from '@/lib/perception/api';
import { inngest } from '@/inngest/client';

/**
 * Run the set now. Safe to press twice: the week's ledger only ever buys answers it does not have
 * yet (new prompts, new platforms, earlier failures), so a second press this week costs nothing.
 */
export const POST = route({}, async ({ db, workspaceId }) => {
  const { count } = await db.from('perception_prompts').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).eq('enabled', true);
  const minute = new Date().toISOString().slice(0, 16);
  if (!count) {
    await inngest.send({ name: 'perception/setup', data: { workspaceId }, id: `perception-setup-manual-${workspaceId}-${minute}` });
    return envelope({ started: 'setup' });
  }
  await inngest.send({ name: 'perception/run', data: { workspaceId }, id: `perception-run-manual-${workspaceId}-${minute}` });
  return envelope({ started: 'run' });
});
