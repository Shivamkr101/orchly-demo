// Deletes saved results a day after they expire: every file under the result (the Parquet and any
// exports made from it) and then the agent_results row. Storage has no lifecycle rules, so this job
// is what keeps the agent-results bucket from growing (src/lib/results/store.ts).
import { inngest } from './client';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { RESULTS_BUCKET } from '@/lib/results/store';

const BATCH = 200;
const GRACE_MS = 24 * 3_600_000;

export const agentResultsCleanup = inngest.createFunction(
  { id: 'agent-results-cleanup', name: 'Saved results cleanup', concurrency: { limit: 1 } },
  { cron: 'TZ=UTC 40 * * * *' },
  async ({ step }) => {
    let deleted = 0;
    for (let round = 0; round < 20; round++) {
      const n = await step.run(`delete-${round}`, async () => {
        const db = getSupabaseAdmin();
        const { data, error } = await db.from('agent_results').select('id, workspace_id')
          .lt('expires_at', new Date(Date.now() - GRACE_MS).toISOString()).limit(BATCH);
        if (error) throw new Error(`agent_results read failed: ${error.message}`);
        const rows = (data ?? []) as Array<{ id: string; workspace_id: string }>;
        if (!rows.length) return 0;
        // A result's exports share its id as a prefix, so one listing per workspace finds them all.
        const keys: string[] = [];
        for (const ws of new Set(rows.map((r) => r.workspace_id))) {
          const ids = new Set(rows.filter((r) => r.workspace_id === ws).map((r) => r.id));
          const { data: files } = await db.storage.from(RESULTS_BUCKET).list(ws, { limit: 1000 });
          for (const f of files ?? []) if (ids.has(f.name.slice(0, 18))) keys.push(`${ws}/${f.name}`);
        }
        for (let i = 0; i < keys.length; i += 100) {
          const { error: rmError } = await db.storage.from(RESULTS_BUCKET).remove(keys.slice(i, i + 100));
          if (rmError) throw new Error(`agent-results remove failed: ${rmError.message}`);
        }
        const { error: delError } = await db.from('agent_results').delete().in('id', rows.map((r) => r.id));
        if (delError) throw new Error(`agent_results delete failed: ${delError.message}`);
        return rows.length;
      });
      deleted += n;
      if (n < BATCH) break;
    }
    return { deleted };
  },
);
