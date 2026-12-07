import type { Db } from '@/lib/supabase/db';
import { queryPipe } from '@/lib/tinybird/query';
import { withViewCache } from '@/lib/cache/redis-cache';
import { bumpVisibilityVersion } from '@/lib/ai-visibility/data-version';
import { VISIBILITY_VIEW_TTL_SECONDS } from '@/lib/ai-visibility/route-kit';
import { CHECKABLE_SECTIONS } from './context';
import type { GroupKind } from './types';

/**
 * Read side of Perception: one function per screen, each a handful of pipe calls in parallel, cached
 * whole under the workspace's 'visibility' data version. Perception is part of AI Visibility, so it
 * shares that version: a newly analysed answer signals the debounced bump (lib/ai-visibility/
 * data-version), and an edit (rename, merge, override) bumps it at once through the function below.
 */

/** Retire every cached Perception (and AI-visibility) view for the workspace, now. */
export async function bumpPerceptionVersion(ws: string): Promise<void> {
  await bumpVisibilityVersion(ws);
}

function cached<T>(ws: string, name: string, params: Record<string, unknown>, fn: () => Promise<T>): Promise<T> {
  return withViewCache({
    workspaceId: ws, domain: 'visibility', view: `perception-${name}:v1`, params,
    ttlSeconds: VISIBILITY_VIEW_TTL_SECONDS, compute: fn,
  });
}

export interface RangeParams { date_from?: string; date_to?: string; platform?: string[] }

/** Tinybird answers counts as numbers or as numeric strings, depending on the column type. */
type Num = number | string;

interface GroupStatPipeRow {
  group_id: string; label: string; origin: string; answers: Num; positive: Num; neutral: Num; negative: Num;
  phrasings: Num; platforms: string[] | null; last_seen: string; recent_answers: Num; prominence: Num;
  total_answers: Num; recent_total: Num; supported: Num; contradicted: Num;
}
interface MarketRankRow { group_id: string; brand_id: string; answers: Num; score: Num; named_first: Num; named: Num }
interface BrandToneRow { brand_id: string; answers: Num; positive: Num; neutral: Num; negative: Num; negative_answers: Num }
interface AccuracyRow { week: string; claims: Num; supported: Num; contradicted: Num; answers: Num; contradicted_claims: Num }
interface ClaimPipeRow {
  claim_key: string; claim_text: string; fact_id: string | null; answers: Num; statements: Num; contradicted: Num;
  supported: Num; dismissed: Num; platforms: string[] | null; last_seen: string; row_verdict: string;
}
interface FactStatRow { fact_id: string; supported: Num; contradicted: Num; answers: Num; last_seen: string | null }
interface StatementRow {
  statement_id: string; answer_id: string; prompt_id: string; prompt_type: string; platform: string; event_time: string;
  term_text: string; claim_text: string; quote: string; tone: Num; verdict: string | null; fact_id: string | null;
}
interface SourceRow { url: string; domain: string; title: string; source_type: string; answers: Num; platforms: string[] | null }
interface PromptStatRow { prompt_id: string; answers: Num; last_run: string; platforms: string[] | null; statements: Num | null; claims: Num | null; contradicted: Num | null }

type PipeArgs = Record<string, string | number | string[]>;

function pipeRange(r: RangeParams): PipeArgs {
  const p: PipeArgs = {};
  if (r.date_from) p.date_from = r.date_from;
  if (r.date_to) p.date_to = r.date_to;
  if (r.platform?.length) p.platform = r.platform;
  return p;
}

export interface TrackedBrand { id: string; name: string; domain: string | null; isOwn: boolean }

export async function trackedBrands(db: Db, ws: string): Promise<TrackedBrand[]> {
  const { data } = await db.from('workspace_brands').select('id, canonical_name, primary_domain, kind, created_at')
    .eq('workspace_id', ws).eq('is_active', true).in('kind', ['own', 'competitor']).order('created_at');
  const rows = ((data ?? []) as { id: string; canonical_name: string; primary_domain: string | null; kind: string }[])
    .map((r) => ({ id: r.id, name: r.canonical_name, domain: r.primary_domain, isOwn: r.kind === 'own' }));
  return [...rows.filter((r) => r.isOwn), ...rows.filter((r) => !r.isOwn)];
}

interface GroupStat {
  groupId: string;
  label: string;
  origin: 'found' | 'target';
  answers: number;
  positive: number;
  neutral: number;
  negative: number;
  phrasings: number;
  platforms: string[];
  lastSeen: string;
  recentAnswers: number;
  prominence: number;
  totalAnswers: number;
  recentTotal: number;
  supported: number;
  contradicted: number;
}

function toGroupStat(r: GroupStatPipeRow): GroupStat {
  return {
    groupId: r.group_id, label: r.label, origin: r.origin === 'target' ? 'target' : 'found',
    answers: Number(r.answers), positive: Number(r.positive), neutral: Number(r.neutral), negative: Number(r.negative),
    phrasings: Number(r.phrasings), platforms: r.platforms ?? [], lastSeen: r.last_seen,
    recentAnswers: Number(r.recent_answers), prominence: Number(r.prominence),
    totalAnswers: Number(r.total_answers), recentTotal: Number(r.recent_total),
    supported: Number(r.supported), contradicted: Number(r.contradicted),
  };
}

/**
 * Everything the Attributes and Objections views need, for one brand.
 *
 * One wave: the brand list, the status reads and the target labels (Postgres, all live, since several
 * writers change them without a version bump) run together with the cached pipe payload. The brand to
 * show is resolved from the workspace context first, so nothing waits on Postgres to build the key.
 */
export async function perceptionOverview(
  db: Db, ws: string, brandId: string | null, range: RangeParams,
  ctxBrands?: TrackedBrand[],
) {
  const recentFrom = new Date(Date.now() - 8 * 86400_000).toISOString().slice(0, 19).replace('T', ' ');
  const pick = (list: TrackedBrand[]) => list.find((b) => b.id === brandId) ?? list.find((b) => b.isOwn) ?? list[0] ?? null;
  const keyBrand = ctxBrands ? pick(ctxBrands) : null;

  const pipes = (brand: TrackedBrand, ids: string[]) => {
    const base = { workspace_id: ws, ...pipeRange(range) };
    return cached(ws, 'overview', { brand: brand.id, ...range }, async () => {
      const [attributes, objections, market, tone] = await Promise.all([
        queryPipe<GroupStatPipeRow>('perception_group_stats', { ...base, brand_id: brand.id, kind: 'attribute', recent_from: recentFrom }),
        queryPipe<GroupStatPipeRow>('perception_group_stats', { ...base, brand_id: brand.id, kind: 'objection', recent_from: recentFrom }),
        ids.length ? queryPipe<MarketRankRow>('perception_market_rank', { ...base, brand_ids: ids }) : Promise.resolve([] as MarketRankRow[]),
        queryPipe<BrandToneRow>('perception_brand_tone', base),
      ]);
      return {
        attributes: attributes.map(toGroupStat),
        objections: objections.map(toGroupStat),
        market: market.map((m) => ({ groupId: m.group_id, brandId: m.brand_id, answers: Number(m.answers), score: Number(m.score), namedFirst: Number(m.named_first), named: Number(m.named) })),
        tone: tone.map((t) => ({ brandId: t.brand_id, answers: Number(t.answers), positive: Number(t.positive), neutral: Number(t.neutral), negative: Number(t.negative), negativeAnswers: Number(t.negative_answers) })),
      };
    });
  };

  const [brands, settings, promptCount, lastAnswer, targets, early] = await Promise.all([
    trackedBrands(db, ws),
    db.from('perception_settings').select('enabled, generated_at, last_run_at, last_run_week, category').eq('workspace_id', ws).maybeSingle(),
    db.from('perception_prompts').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('enabled', true),
    db.from('perception_answers').select('completed_at').eq('workspace_id', ws).eq('status', 'done').order('completed_at', { ascending: false }).limit(1),
    // Target attributes nobody has named yet still belong in the heatmap, with their labels.
    db.from('perception_groups').select('id, label').eq('workspace_id', ws).eq('kind', 'attribute').eq('origin', 'target').eq('hidden', false),
    keyBrand ? pipes(keyBrand, ctxBrands!.map((b) => b.id)) : Promise.resolve(null),
  ]);
  const status = {
    prompts: promptCount.count ?? 0,
    enabled: settings.data?.enabled ?? true,
    generatedAt: settings.data?.generated_at ?? null,
    lastRunAt: settings.data?.last_run_at ?? null,
    lastAnswerAt: lastAnswer.data?.[0]?.completed_at ?? null,
    category: settings.data?.category ?? null,
  };
  const brand = pick(brands);
  if (!brand) return { brands, brand: null, status, targets: [] as { id: string; label: string }[], attributes: [] as GroupStat[], objections: [] as GroupStat[], market: [] as { groupId: string; brandId: string; answers: number; score: number; namedFirst: number; named: number }[], tone: [] as { brandId: string; answers: number; positive: number; neutral: number; negative: number; negativeAnswers: number }[] };

  // The context and Postgres agree on the brand in all but a race with a brand edit; then the
  // Postgres answer wins and the pipes run once more for it.
  const data = early && keyBrand?.id === brand.id ? early : await pipes(brand, brands.map((b) => b.id));
  return { brands, brand, status, targets: (targets.data ?? []) as { id: string; label: string }[], ...data };
}

export interface ClaimRow {
  claimKey: string; claimText: string; factId: string | null; answers: number; statements: number;
  contradicted: number; supported: number; dismissed: number; platforms: string[]; lastSeen: string; verdict: string;
}

export async function factCheck(
  db: Db, ws: string, range: RangeParams,
  opts: { verdict?: string; search?: string; limit?: number; offset?: number } = {},
) {
  const brands = await trackedBrands(db, ws);
  const own = brands.find((b) => b.isOwn) ?? null;
  const { data: factRows } = await db.from('brain_items').select('id, section, content, fact_check')
    .eq('workspace_id', ws).eq('scope', 'workspace').eq('kind', 'fact').eq('status', 'active')
    .in('section', CHECKABLE_SECTIONS as unknown as string[]).is('superseded_by', null).order('sort');
  const facts = ((factRows ?? []) as { id: string; section: string; content: string; fact_check: boolean }[]);
  if (!own) return { own: null, totals: null, weeks: [], claims: [], facts: [] };

  const base = { workspace_id: ws, brand_id: own.id, ...pipeRange(range) };
  const data = await cached(ws, 'facts', { ...range, ...opts }, async () => {
    const claimParams: PipeArgs = { ...base, limit: opts.limit ?? 100, offset: opts.offset ?? 0 };
    if (opts.verdict) claimParams.verdict = opts.verdict;
    if (opts.search) claimParams.search = opts.search;
    const [accuracy, claims, byFact] = await Promise.all([
      queryPipe<AccuracyRow>('perception_accuracy', base),
      queryPipe<ClaimPipeRow>('perception_claims', claimParams),
      queryPipe<FactStatRow>('perception_facts', base),
    ]);
    return { accuracy, claims, byFact };
  });

  const total = data.accuracy.find((w) => String(w.week).startsWith('1970'));
  const weeks = data.accuracy.filter((w) => !String(w.week).startsWith('1970')).map((w) => ({
    week: String(w.week).slice(0, 10), claims: Number(w.claims), supported: Number(w.supported),
    contradicted: Number(w.contradicted), answers: Number(w.answers),
  }));
  const factStats = new Map(data.byFact.map((f) => [f.fact_id, f]));
  return {
    own,
    totals: total ? {
      claims: Number(total.claims), supported: Number(total.supported), contradicted: Number(total.contradicted),
      answers: Number(total.answers), contradictedClaims: Number(total.contradicted_claims),
    } : { claims: 0, supported: 0, contradicted: 0, answers: 0, contradictedClaims: 0 },
    weeks,
    claims: data.claims.map((c): ClaimRow => ({
      claimKey: c.claim_key, claimText: c.claim_text, factId: c.fact_id || null, answers: Number(c.answers),
      statements: Number(c.statements), contradicted: Number(c.contradicted), supported: Number(c.supported),
      dismissed: Number(c.dismissed), platforms: c.platforms ?? [], lastSeen: c.last_seen, verdict: c.row_verdict,
    })),
    facts: facts.map((f) => {
      const s = factStats.get(f.id);
      return {
        id: f.id, section: f.section, content: f.content, checking: f.fact_check,
        supported: Number(s?.supported ?? 0), contradicted: Number(s?.contradicted ?? 0),
        answers: Number(s?.answers ?? 0), lastSeen: s?.last_seen ?? null,
      };
    }),
  };
}

/** Quotes and sources behind one group or one claim. */
export async function evidence(
  db: Db, ws: string,
  q: { kind: GroupKind | 'claim'; groupId?: string; claimKey?: string; brandId?: string } & RangeParams,
) {
  const base: PipeArgs = { workspace_id: ws, kind: q.kind, ...pipeRange(q) };
  if (q.brandId) base.brand_id = q.brandId;
  if (q.groupId) base.group_id = q.groupId;
  if (q.claimKey) base.claim_key = q.claimKey;
  const data = await cached(ws, 'evidence', base, async () => {
    const [statements, sources] = await Promise.all([
      queryPipe<StatementRow>('perception_statements_list', { ...base, limit: 60 }),
      queryPipe<SourceRow>('perception_sources', { ...base, limit: 25 }),
    ]);
    return { statements, sources };
  });
  const promptIds = [...new Set(data.statements.map((s) => s.prompt_id))];
  const { data: prompts } = promptIds.length
    ? await db.from('perception_prompts').select('id, text, type').in('id', promptIds)
    : { data: [] };
  const promptBy = new Map(((prompts ?? []) as { id: string; text: string; type: string }[]).map((p) => [p.id, p]));

  let terms: { id: string; text: string; occurrences: number }[] = [];
  if (q.groupId) {
    const { data: t } = await db.from('perception_terms').select('id, text, occurrences').eq('workspace_id', ws).eq('group_id', q.groupId).order('occurrences', { ascending: false }).limit(50);
    terms = (t ?? []) as typeof terms;
  }
  return {
    terms,
    statements: data.statements.map((s) => ({
      id: s.statement_id, answerId: s.answer_id, promptId: s.prompt_id, promptText: promptBy.get(s.prompt_id)?.text ?? '',
      promptType: s.prompt_type, platform: s.platform, at: s.event_time, term: s.term_text, claim: s.claim_text,
      quote: s.quote, tone: Number(s.tone), verdict: s.verdict || null, factId: s.fact_id || null,
    })),
    sources: data.sources.map((s) => ({
      url: s.url, domain: s.domain, title: s.title, sourceType: s.source_type, answers: Number(s.answers), platforms: s.platforms ?? [],
    })),
  };
}

export async function promptStats(ws: string, dateFrom?: string) {
  const rows = await cached(ws, 'prompt-stats', { dateFrom }, () =>
    queryPipe<PromptStatRow>('perception_prompt_stats', { workspace_id: ws, ...(dateFrom ? { date_from: dateFrom } : {}) }));
  return new Map(rows.map((r) => [r.prompt_id, {
    answers: Number(r.answers), lastRun: r.last_run, platforms: r.platforms ?? [],
    statements: Number(r.statements ?? 0), claims: Number(r.claims ?? 0), contradicted: Number(r.contradicted ?? 0),
  }]));
}
