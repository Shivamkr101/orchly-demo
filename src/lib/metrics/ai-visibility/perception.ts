import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { type Period } from '@/lib/insight';
import { clip } from './labels';

/**
 * The perception metrics, shaped for a model: labels and plain numbers, the few rows that matter,
 * and a note on how to read them. Reuses the screen's own queries so the agent and the page agree.
 */
export async function buildPerception(workspaceId: string, metric: string, period: Period) {
  const { perceptionOverview, factCheck } = await import('@/lib/perception/queries');
  const db = getSupabaseAdmin();
  const range = { date_from: period.from, date_to: period.to };
  if (metric === 'fact_check') {
    const f = await factCheck(db, workspaceId, range, { verdict: 'contradicted', limit: 30 });
    const facts = new Map(f.facts.map((x) => [x.id, x.content]));
    const judged = (f.totals?.supported ?? 0) + (f.totals?.contradicted ?? 0);
    return {
      summary: {
        accuracy_pct: judged ? Math.round(((f.totals?.supported ?? 0) / judged) * 100) : null,
        claims_checked: f.totals?.claims ?? 0,
        contradicted_claims: f.totals?.contradictedClaims ?? 0,
        answers: f.totals?.answers ?? 0,
        facts_never_mentioned: f.facts.filter((x) => x.checking && x.answers === 0).map((x) => clip(x.content, 160)),
      },
      contradicted: f.claims.map((c) => ({ claim: c.claimText, our_fact: c.factId ? clip(facts.get(c.factId) ?? '', 200) : null, answers: c.answers, platforms: c.platforms, last_seen: c.lastSeen })),
      note: 'accuracy = supported / (supported + contradicted), over claims a Brand Brain fact covers. Each contradicted claim is a concrete wrong statement to correct at its source pages.',
    };
  }
  const o = await perceptionOverview(db, workspaceId, null, range);
  const groups = metric === 'perception_objections' ? o.objections : o.attributes;
  const byBrand = new Map(o.brands.map((b) => [b.id, b.name]));
  const rows = groups.slice(0, 25).map((g) => ({
    label: g.label,
    answers_pct: g.totalAnswers ? Math.round((g.answers / g.totalAnswers) * 100) : 0,
    prominence: Math.round(g.prominence),
    positive: g.positive, neutral: g.neutral, negative: g.negative,
    ...(metric === 'perception_objections'
      ? { our_facts_say: g.contradicted > 0 && g.contradicted >= g.supported ? 'false' : g.supported > 0 ? 'true' : 'not covered' }
      : { tracked_quality: g.origin === 'target' }),
  }));
  const market = metric === 'perception_attributes'
    ? (o.targets ?? []).map((t) => {
        const cells = o.market.filter((m) => m.groupId === t.id && m.answers > 0).sort((a, b) => b.score - a.score)
        return { quality: t.label, named_first: cells.slice(0, 4).map((c) => ({ brand: byBrand.get(c.brandId) ?? c.brandId, score: Math.round(c.score) })) }
      }).filter((m) => m.named_first.length)
    : undefined;
  return {
    brand: o.brand?.name ?? null,
    answers_about_brand: groups[0]?.totalAnswers ?? 0,
    last_answer_at: o.status.lastAnswerAt,
    rows,
    ...(market ? { who_ai_names_first: market } : {}),
    note: metric === 'perception_objections'
      ? 'prominence (0-100) = how often and how early AI raises it. our_facts_say=false means the objection is misinformation (fix its source pages); true means a real limitation (product feedback); not covered means answer it with content.'
      : 'answers_pct = share of answers about the brand that raise the quality; prominence (0-100) = how early. who_ai_names_first ranks brands on best-for answers where no brand is named in the question.',
  };
}
