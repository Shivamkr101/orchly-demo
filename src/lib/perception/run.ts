import { BrightdataService } from '@/lib/ai-visibility/scraping-service/brightdata';
import type { AIModel } from '@/lib/ai-visibility/types';
import { canRunPlatform } from '@/lib/entitlements/server';
import { checkEngineCircuit, countsAgainstEngine, recordEngineOutcome } from '@/lib/ai-visibility/engine-circuit';
import { getBlobStore } from '@/lib/blob-store';
import { getOrgIdFromWorkspace, logProviderCall } from '@/lib/services/ai-usage-logger';
import { loadBrandsAndFacts, loadPerceptionContext } from './context';
import { extractStatements } from './extract';
import { assignTerms } from './grouping';
import { claimKey, weekOf } from './normalize';
import { publishAnswer } from './publish';
import { signalVisibilityDataLanded } from '@/lib/ai-visibility/data-version';
import { reconcilePrompts } from './reconcile';
import type { MinedStatement, PerceptionPrompt, Verdict } from './types';
import type { Db } from '@/lib/supabase/db';
import { log } from '@/lib/log';

/**
 * The run pipeline, as plain functions so the Inngest steps and ops scripts share one code path.
 *
 *   planRun        prompt x platform ledger rows for the week (idempotent on the unique key)
 *   scrapeAnswer   one Bright Data (or Claude) answer, body to the blob store
 *   analyseAnswer  extract + judge, apply the user's verdict overrides, group terms, publish
 */

export interface PlannedAnswer { id: string; workspaceId: string; promptId: string; platform: string }

/**
 * Platforms whose tracked scrapes are mostly failing right now (over 80% of at least 20 runs in the
 * last 24 hours). A failing scrape holds a worker for its full 10-minute timeout, and there are only
 * five, so a broken platform is skipped this run rather than starving the healthy ones. It is picked
 * up by a later run once it recovers (the ledger only ever adds what is missing).
 */
async function unhealthyPlatforms(db: Db): Promise<Set<string>> {
  const since = new Date(Date.now() - 86400_000).toISOString();
  const { data } = await db.from('ai_prompt_executions').select('model, status').gte('created_at', since).limit(20000);
  const tally = new Map<string, { ok: number; failed: number }>();
  for (const r of (data ?? []) as { model: string; status: string }[]) {
    const t = tally.get(r.model) ?? { ok: 0, failed: 0 };
    if (r.status === 'completed') t.ok++;
    else if (r.status === 'failed') t.failed++;
    tally.set(r.model, t);
  }
  return new Set([...tally.entries()].filter(([, t]) => t.ok + t.failed >= 20 && t.failed / (t.ok + t.failed) > 0.8).map(([m]) => m));
}

export async function planRun(db: Db, workspaceId: string, at = new Date()): Promise<{ week: string; answers: PlannedAnswer[]; skipped: string[] }> {
  // New competitors and facts get their prompts before the week is planned (see reconcile.ts).
  await reconcilePrompts(db, workspaceId).catch((e) => log.warn('reconcile failed (running the set as is)', { detail: (e as Error).message }));
  const [ctx, broken] = await Promise.all([loadPerceptionContext(db, workspaceId), unhealthyPlatforms(db)]);
  // A platform the install has no key for would only collect failures.
  const platforms = ctx.platforms.filter((p) => !broken.has(p) && canRunPlatform(p));
  const week = weekOf(at);
  const { data: prompts } = await db
    .from('perception_prompts').select('id').eq('workspace_id', workspaceId).eq('enabled', true);
  const rows = (prompts ?? []).flatMap((p: { id: string }) =>
    platforms.map((platform) => ({ workspace_id: workspaceId, prompt_id: p.id, platform, run_week: week })));
  if (rows.length) {
    const { error } = await db.from('perception_answers').upsert(rows, { onConflict: 'prompt_id,platform,run_week', ignoreDuplicates: true });
    if (error) throw new Error(`perception plan: ${error.message}`);
  }
  // Everything for this week that still needs work: new rows, and earlier failures with retries left.
  const { data: pending } = await db
    .from('perception_answers').select('id, workspace_id, prompt_id, platform')
    .eq('workspace_id', workspaceId).eq('run_week', week)
    .in('status', ['pending', 'failed']).lt('attempts', 3)
    .in('platform', platforms.length ? platforms : ['none']);
  await db.from('perception_settings')
    .update({ last_run_week: week, last_run_at: new Date().toISOString() })
    .eq('workspace_id', workspaceId);
  return {
    week,
    skipped: ctx.platforms.filter((p) => !platforms.includes(p)),
    answers: ((pending ?? []) as { id: string; workspace_id: string; prompt_id: string; platform: string }[])
      .map((r) => ({ id: r.id, workspaceId: r.workspace_id, promptId: r.prompt_id, platform: r.platform })),
  };
}

export interface ScrapedAnswer {
  status: 'scraped' | 'empty' | 'skip';
  citations: Array<{ url?: string; domain?: string; title?: string; position?: number }>;
  country: string;
}

/** Buy one answer. Never re-buys a row that already has one. */
export async function scrapeAnswer(db: Db, answerId: string): Promise<ScrapedAnswer> {
  const { data: row } = await db
    .from('perception_answers')
    .select('id, workspace_id, prompt_id, platform, status, attempts, perception_prompts(text, enabled)')
    .eq('id', answerId).maybeSingle();
  const r = row;
  if (!r || !r.perception_prompts?.enabled || r.status === 'done' || r.status === 'empty') {
    return { status: 'skip', citations: [], country: 'US' };
  }
  const { data: settings } = await db.from('perception_settings').select('country').eq('workspace_id', r.workspace_id).maybeSingle();
  const country = (settings as { country?: string } | null)?.country ?? 'US';

  // The engine is failing for everyone (the tracker's breaker is shared): close this answer without
  // buying it. Returned, not thrown, so Inngest does not retry it into the same open circuit.
  const circuit = await checkEngineCircuit(r.platform);
  if (!circuit.allowed) {
    await markFailed(db, answerId, `Skipped: ${r.platform} circuit open after ${circuit.failures} consecutive failures (${circuit.reason}); not sent to Bright Data`);
    return { status: 'skip', citations: [], country };
  }
  await db.from('perception_answers').update({ attempts: (r.attempts ?? 0) + 1 }).eq('id', answerId);

  const startedAt = Date.now();
  let result;
  try {
    result = await new BrightdataService().executeSinglePrompt(r.platform as AIModel, r.perception_prompts.text, { country, webSearch: true }, {
      promptId: r.prompt_id, workspaceId: r.workspace_id, feature: 'perception-scan',
    });
  } catch (e) {
    if (countsAgainstEngine(e)) await recordEngineOutcome(r.platform, false);
    const msg = (e as Error).message ?? String(e);
    // Google shows no AI Overview for many questions. That is an answer ("nothing"), not a failure.
    if (/no ai overview/i.test(msg)) {
      await db.from('perception_answers').update({ status: 'empty', error: null, completed_at: new Date().toISOString() }).eq('id', answerId);
      return { status: 'empty', citations: [], country };
    }
    throw e;
  } finally {
    const orgId = await getOrgIdFromWorkspace(db, r.workspace_id).catch(() => null);
    if (orgId && r.platform !== 'claude') {
      await logProviderCall(db, {
        organization_id: orgId, workspace_id: r.workspace_id, feature: 'perception-scan', vendor: 'brightdata',
        unitKind: 'scrape', units: 1, duration_ms: Date.now() - startedAt,
        request_metadata: { answer_id: answerId, platform: r.platform },
      }).catch(() => undefined);
    }
  }

  await recordEngineOutcome(r.platform, true);
  const text = (result.metadata?.markdownResponse || result.response || '').trim();
  if (text.length < 40) {
    await db.from('perception_answers').update({ status: 'empty', completed_at: new Date().toISOString() }).eq('id', answerId);
    return { status: 'empty', citations: [], country };
  }
  await getBlobStore().putResponse(r.workspace_id, answerId, { response_text: result.response ?? text, markdown_response: result.metadata?.markdownResponse });
  await db.from('perception_answers').update({ status: 'scraped', error: null }).eq('id', answerId);
  return {
    status: 'scraped',
    country,
    citations: (result.citations ?? []).map((c) => ({ url: c.url, domain: c.domain, title: c.title, position: c.position })),
  };
}

/** The user's standing verdicts ("this is not wrong") win over the model's. */
async function applyOverrides(db: Db, workspaceId: string, statements: MinedStatement[]): Promise<void> {
  const claims = statements.filter((s) => s.kind === 'claim');
  if (!claims.length) return;
  const keys = claims.map((s) => claimKey(s.claim));
  const { data } = await db.from('perception_claim_overrides').select('claim_key, verdict, fact_id').eq('workspace_id', workspaceId).in('claim_key', keys);
  const by = new Map(((data ?? []) as { claim_key: string; verdict: Verdict; fact_id: string | null }[]).map((o) => [o.claim_key, o]));
  for (const s of claims) {
    const o = by.get(claimKey(s.claim));
    if (o) { s.verdict = o.verdict; s.factId = o.fact_id ?? s.factId ?? null; }
  }
}

export async function analyseAnswer(
  db: Db,
  answerId: string,
  scraped: ScrapedAnswer,
): Promise<{ statements: number }> {
  const { data: row } = await db
    .from('perception_answers')
    .select('id, workspace_id, platform, created_at, perception_prompts(id, type, text, subject_brand_id, rival_brand_id, group_id, fact_id)')
    .eq('id', answerId).maybeSingle();
  const r = row;
  if (!r?.perception_prompts) return { statements: 0 };
  const prompt = r.perception_prompts as PerceptionPrompt;
  const workspaceId = r.workspace_id as string;

  const body = await getBlobStore().getResponse(workspaceId, answerId);
  const answer = body?.markdown_response || body?.response_text || '';
  const [base, settingsRes, labelsRes] = await Promise.all([
    loadBrandsAndFacts(db, workspaceId),
    db.from('perception_settings').select('category').eq('workspace_id', workspaceId).maybeSingle(),
    db.from('perception_groups').select('kind, label').eq('workspace_id', workspaceId).eq('hidden', false).order('updated_at', { ascending: false }).limit(160),
  ]);
  const groupLabels = (labelsRes.data ?? []) as { kind: string; label: string }[];
  const labels = {
    attribute: groupLabels.filter((g) => g.kind === 'attribute').slice(0, 80).map((g) => g.label),
    objection: groupLabels.filter((g) => g.kind === 'objection').slice(0, 80).map((g) => g.label),
  };
  const brands = [...(base.own ? [base.own] : []), ...base.competitors];

  const { statements, brandsNamed } = await extractStatements({
    answer,
    promptText: prompt.text,
    promptType: prompt.type,
    brands,
    own: base.own,
    facts: base.facts,
    category: (settingsRes.data as { category?: string } | null)?.category ?? null,
    labels,
  }, { db, workspaceId, answerId });

  await applyOverrides(db, workspaceId, statements);
  await assignTerms(db, workspaceId, statements);
  await publishAnswer({
    workspaceId,
    answerId,
    prompt,
    platform: r.platform,
    country: scraped.country,
    // The ledger row's time, not now: a retried publish must post byte-identical rows so the
    // Events API dedup drops the repeat.
    at: new Date(r.created_at),
    brandsNamed,
    statements,
    citations: scraped.citations,
    own: base.own,
    competitors: base.competitors,
  });

  const now = new Date().toISOString();
  await Promise.all([
    db.from('perception_answers').update({ status: 'done', statements: Math.min(statements.length, 32000), completed_at: now, error: null }).eq('id', answerId),
    db.from('perception_prompts').update({ last_run_at: now }).eq('id', prompt.id),
  ]);
  // Debounced: a week's run lands many answers, and the views need retiring once, not per answer.
  signalVisibilityDataLanded(workspaceId);
  return { statements: statements.length };
}

export async function markFailed(db: Db, answerId: string, error: string): Promise<void> {
  await db.from('perception_answers').update({ status: 'failed', error: error.slice(0, 500) }).eq('id', answerId);
}
