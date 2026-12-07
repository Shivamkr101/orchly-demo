import { ingest } from '@/lib/analytics/write';
import { toTbDateTime } from '@/lib/tinybird/events';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import { claimKey, stableUuid, termKey } from './normalize';
import type { MinedStatement, PerceptionBrand, PerceptionPrompt } from './types';

/**
 * One analysed perception answer -> Tinybird. Payloads are deterministic for a given analysis
 * (statement ids derive from the answer id and position), so an Inngest retry re-posts identical
 * rows and the Events API dedup keeps them from counting twice.
 */
export interface PublishAnswerInput {
  workspaceId: string;
  answerId: string;
  prompt: Pick<PerceptionPrompt, 'id' | 'type' | 'subject_brand_id' | 'rival_brand_id' | 'group_id' | 'fact_id'>;
  platform: string;
  country: string;
  at: Date;
  brandsNamed: string[];
  statements: MinedStatement[];
  citations: Array<{ url?: string; domain?: string; title?: string; position?: number }>;
  own: PerceptionBrand | null;
  competitors: PerceptionBrand[];
}

function sourceTypeOf(domain: string | null, own: PerceptionBrand | null, competitors: PerceptionBrand[]): 'owned' | 'competitor' | 'earned' {
  if (!domain) return 'earned';
  const hit = (d: string | null) => !!d && (domain === d || domain.endsWith(`.${d}`));
  if (own && hit(normalizeDomain(own.domain))) return 'owned';
  if (competitors.some((c) => hit(normalizeDomain(c.domain)))) return 'competitor';
  return 'earned';
}

export async function publishAnswer(input: PublishAnswerInput): Promise<void> {
  const et = toTbDateTime(input.at);
  const base = { workspace_id: input.workspaceId, answer_id: input.answerId };
  const version = input.at.getTime();

  const statements = input.statements.map((s, i) => ({
    ...base,
    statement_id: stableUuid(input.answerId, String(i), s.kind, s.brandId),
    prompt_id: input.prompt.id,
    prompt_type: input.prompt.type,
    platform: input.platform,
    event_time: et,
    brand_id: s.brandId,
    kind: s.kind,
    term_key: s.kind === 'claim' ? '' : termKey(s.term),
    term_text: s.term,
    claim_key: s.kind === 'claim' ? claimKey(s.claim) : '',
    claim_text: s.claim,
    quote: s.quote,
    tone: s.tone,
    ordinal: s.ordinal,
  }));

  const verdicts = input.statements
    .map((s, i) => ({ s, row: statements[i] }))
    .filter(({ s }) => s.kind === 'claim' && s.verdict)
    .map(({ s, row }) => ({
      workspace_id: input.workspaceId,
      statement_id: row.statement_id,
      answer_id: input.answerId,
      brand_id: s.brandId,
      claim_key: row.claim_key,
      fact_id: s.factId ?? '',
      verdict: s.verdict!,
      origin: 'model',
      event_time: et,
      version,
    }));

  const seenUrls = new Set<string>();
  const citations = input.citations
    .filter((c) => c.url && !seenUrls.has(c.url) && seenUrls.add(c.url))
    .map((c, i) => {
      const domain = normalizeDomain(c.domain || c.url) ?? '';
      return {
        ...base,
        prompt_id: input.prompt.id,
        platform: input.platform,
        event_time: et,
        url: c.url!,
        domain,
        title: (c.title ?? '').slice(0, 300),
        source_type: sourceTypeOf(domain || null, input.own, input.competitors),
        position: c.position ?? i + 1,
      };
    });

  await Promise.all([
    ingest('perception_answers', [{
      ...base,
      prompt_id: input.prompt.id,
      prompt_type: input.prompt.type,
      subject_brand_id: input.prompt.subject_brand_id ?? '',
      rival_brand_id: input.prompt.rival_brand_id ?? '',
      group_id: input.prompt.group_id ?? '',
      fact_id: input.prompt.fact_id ?? '',
      platform: input.platform,
      country: input.country,
      event_time: et,
      brands_named: input.brandsNamed,
    }]),
    ingest('perception_statements', statements),
    ingest('perception_verdicts', verdicts),
    ingest('perception_citations', citations),
  ]);
}
