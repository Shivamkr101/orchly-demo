/**
 * Perception ops, run locally against the configured environment with the same code the Inngest
 * functions use (docs/features/perception.md).
 *
 *   npx tsx scripts/perception.ts generate <workspace-slug-or-id> [--replace]
 *   npx tsx scripts/perception.ts run <workspace-slug-or-id> [--limit N]     plan this week, scrape + analyse
 *   npx tsx scripts/perception.ts status <workspace-slug-or-id>
 *   npx tsx scripts/perception.ts regroup <workspace-slug-or-id>            merge look-alike found groups
 *
 * `run` buys real answers (Bright Data), so it only runs what this week's ledger still lacks.
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
import { createClient } from '@supabase/supabase-js';
import { generatePerceptionPrompts } from '@/lib/perception/generate';
import { planRun, scrapeAnswer, analyseAnswer, markFailed } from '@/lib/perception/run';
import { syncTermMap } from '@/lib/perception/grouping';
import { cosineSim } from '@/lib/ai-visibility/embeddings';

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const CONCURRENCY = 4;

async function resolveWorkspace(ref: string): Promise<{ id: string; name: string }> {
  const col = /^[0-9a-f-]{36}$/.test(ref) ? 'id' : 'slug';
  const { data } = await db.from('workspaces').select('id, name').eq(col, ref).maybeSingle();
  if (!data) throw new Error(`workspace not found: ${ref}`);
  return data as { id: string; name: string };
}

async function pool<T>(items: T[], n: number, fn: (t: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; await fn(items[i], i); }
  }));
}

async function main() {
  const [cmd, ref, ...rest] = process.argv.slice(2);
  if (!cmd || !ref) throw new Error('usage: perception.ts generate|run|status <workspace>');
  const ws = await resolveWorkspace(ref);
  console.log(`${cmd} · ${ws.name} (${ws.id})`);

  if (cmd === 'generate') {
    const out = await generatePerceptionPrompts(db, ws.id, { replace: rest.includes('--replace') });
    console.log(`created ${out.created} prompts · category: ${out.category}`);
  }

  if (cmd === 'run') {
    const limitIdx = rest.indexOf('--limit');
    const limit = limitIdx >= 0 ? Number(rest[limitIdx + 1]) : Infinity;
    const plan = await planRun(db, ws.id);
    const todo = plan.answers.slice(0, limit);
    console.log(`week ${plan.week}: ${plan.answers.length} pending, running ${todo.length}${plan.skipped.length ? ` · skipping failing platforms: ${plan.skipped.join(', ')}` : ''}`);
    let done = 0;
    await pool(todo, CONCURRENCY, async (a) => {
      const t0 = Date.now();
      try {
        const s = await scrapeAnswer(db, a.id);
        const r = s.status === 'scraped' ? await analyseAnswer(db, a.id, s) : { statements: 0 };
        console.log(`[${++done}/${todo.length}] ${a.platform.padEnd(18)} ${s.status.padEnd(7)} ${String(r.statements).padStart(3)} statements ${((Date.now() - t0) / 1000).toFixed(0)}s`);
      } catch (e) {
        await markFailed(db, a.id, (e as Error).message);
        console.log(`[${++done}/${todo.length}] ${a.platform.padEnd(18)} FAILED  ${(e as Error).message.slice(0, 120)}`);
      }
    });
  }

  if (cmd === 'regroup') {
    // Smaller found groups fold into a bigger look-alike (label embeddings, the grouping threshold).
    // Renamed, hidden and target groups are left alone, and so are terms a user placed by hand.
    const JOIN = 0.62;
    const [{ data: groups }, { data: terms }] = await Promise.all([
      db.from('perception_groups').select('id, kind, label, origin, label_locked, hidden, embedding').eq('workspace_id', ws.id),
      db.from('perception_terms').select('group_id').eq('workspace_id', ws.id),
    ]);
    const size = new Map<string, number>();
    for (const t of (terms ?? []) as { group_id: string | null }[]) if (t.group_id) size.set(t.group_id, (size.get(t.group_id) ?? 0) + 1);
    const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v) as number[] | null;
    const all = ((groups ?? []) as any[]).map((g) => ({ ...g, vec: parse(g.embedding), n: size.get(g.id) ?? 0 }))
      .sort((a, b) => b.n - a.n || (a.origin === 'target' ? -1 : 1));
    const merged = new Set<string>();
    let count = 0;
    for (const small of [...all].reverse()) {
      if (small.origin !== 'found' || small.label_locked || small.hidden || !small.vec || merged.has(small.id)) continue;
      const into = all.find((big) => big.id !== small.id && !merged.has(big.id) && big.kind === small.kind && big.vec
        && (big.n > small.n || (big.n === small.n && big.origin === 'target')) && cosineSim(big.vec, small.vec) >= JOIN);
      if (!into) continue;
      await db.from('perception_terms').update({ group_id: into.id }).eq('group_id', small.id).eq('pinned', false);
      await db.from('perception_prompts').update({ group_id: into.id }).eq('group_id', small.id);
      const { count: left } = await db.from('perception_terms').select('id', { count: 'exact', head: true }).eq('group_id', small.id);
      if (!left) await db.from('perception_groups').delete().eq('id', small.id);
      merged.add(small.id);
      into.n += small.n;
      count++;
      console.log(`  ${small.kind}: "${small.label}" -> "${into.label}"`);
    }
    await syncTermMap(db, ws.id);
    console.log(`merged ${count} groups`);
  }

  if (cmd === 'status') {
    const { data } = await db.from('perception_answers').select('status, platform').eq('workspace_id', ws.id);
    const by = new Map<string, number>();
    for (const r of (data ?? []) as { status: string; platform: string }[]) by.set(`${r.platform}:${r.status}`, (by.get(`${r.platform}:${r.status}`) ?? 0) + 1);
    console.log(Object.fromEntries([...by.entries()].sort()));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
