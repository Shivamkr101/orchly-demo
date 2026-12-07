import { BrandResolver } from '@/lib/brand-identity/resolver';
import { normalizeDomain } from '@/lib/brand-identity/normalize';
import type { DetectedBrand } from '@/lib/ai-visibility/analysis-service/grounded-detector';
import { analyticsWritable, ingest } from '@/lib/analytics/write';
import {
  toTbDateTime,
  type ExecutionEvent,
  type MentionEvent,
  type CitationEvent,
  type FanoutEvent,
  type MeasurementSurface,
  type Platform,
} from './events';
import { log } from '@/lib/log';

/**
 * Maps a single analyzed execution (detector output + citations + fanouts) into Tinybird events and
 * ingests them. Brand identity is resolved to a canonical brand_id via the BrandResolver, so aliases
 * roll up. Citation sources are attributed to a brand ONLY if they match an already-known brand
 * (no new discovered brands minted from citation domains). Fully non-throwing: logs and returns
 * counts so the caller can fire-and-forget without risking the main execution.
 */

interface PublishContext {
  executionId: string;
  workspaceId: string;
  topicId: string;
  promptId: string;
  platform: Platform;
  country: string;
  measurementSurface?: MeasurementSurface;
  status: 'completed' | 'failed';
  executionDurationMs: number;
  costUsd: number;
  eventTime: Date;
}

export interface PublishInputs {
  ctx: PublishContext;
  resolver: BrandResolver;
  brands: DetectedBrand[];
  citations: Array<{ domain?: string; url?: string; title?: string; position?: number; contentType?: string; sourceType?: string }>;
  primaryDomain?: string | null;
  fanoutQueries?: string[];
}

export async function publishExecutionToTinybird(inputs: PublishInputs): Promise<{ ok: boolean }> {
  const { ctx, resolver, brands, citations, primaryDomain, fanoutQueries } = inputs;
  if (!analyticsWritable()) return { ok: false }; // not configured -> skip silently
  const et = toTbDateTime(ctx.eventTime);
  const primaryDom = normalizeDomain(primaryDomain);

  try {
    await resolver.load();

    // Mentions (sentiment rides on each mention row)
    const mentionEvents: MentionEvent[] = [];
    let totalMentions = 0;

    for (const b of brands) {
      const resolved = await resolver.resolve(b.name, null); // identity by name; never a guessed domain
      if (!resolved) continue;
      totalMentions += b.mentionCount;

      mentionEvents.push({
        execution_id: ctx.executionId,
        workspace_id: ctx.workspaceId,
        topic_id: ctx.topicId,
        prompt_id: ctx.promptId,
        platform: ctx.platform,
        country: ctx.country,
        event_time: et,
        brand_id: resolved.brandId,
        brand_name: resolved.canonicalName,
        detected_name: b.name,
        detected_domain: '',
        is_primary_brand: resolved.isPrimary ? 1 : 0,
        brand_type: resolved.kind,
        mention_type: b.mentionType,
        mention_count: b.mentionCount,
        rank: b.rank ?? 0,
        first_position: b.firstPosition ?? 0,
        sentiment_score: Math.round(b.sentimentScore),
        sentiment_label: b.sentimentLabel,
        confidence_score: b.confidence,
        context: (b.evidence ?? '').slice(0, 500),
      });
    }

    // Citations
    const citationEvents: CitationEvent[] = [];
    for (const [i, c] of (citations ?? []).entries()) {
      const sd = normalizeDomain(c.domain ?? c.url);
      if (!sd) continue;
      const brandId = resolver.matchExisting(undefined, sd); // attribute only to known brands
      citationEvents.push({
        execution_id: ctx.executionId,
        workspace_id: ctx.workspaceId,
        topic_id: ctx.topicId,
        platform: ctx.platform,
        country: ctx.country,
        event_time: et,
        source_domain: sd,
        brand_id: brandId,
        url: c.url ?? '',
        title: c.title ?? '',
        position: c.position ?? i + 1,
        content_type: c.contentType ?? '',
        source_type: c.sourceType ?? '',
        is_primary_domain: primaryDom && sd === primaryDom ? 1 : 0,
      });
    }

    // Fanouts
    const fanoutEvents: FanoutEvent[] = (fanoutQueries ?? [])
      .map((q) => (q ?? '').trim())
      .filter(Boolean)
      .map((q, idx) => ({
        execution_id: ctx.executionId,
        workspace_id: ctx.workspaceId,
        topic_id: ctx.topicId,
        prompt_id: ctx.promptId,
        platform: ctx.platform,
        country: ctx.country,
        event_time: et,
        query_text: q,
        query_normalized: q.toLowerCase(),
        query_index: idx,
      }));

    // Execution (parent)
    const executionEvent: ExecutionEvent = {
      execution_id: ctx.executionId,
      workspace_id: ctx.workspaceId,
      topic_id: ctx.topicId,
      prompt_id: ctx.promptId,
      platform: ctx.platform,
      country: ctx.country,
      measurement_surface: ctx.measurementSurface ?? 'ui_scrape',
      status: ctx.status,
      execution_duration_ms: Math.round(ctx.executionDurationMs),
      cost_usd: ctx.costUsd,
      total_brands_detected: brands.length,
      total_brand_mentions: totalMentions,
      event_time: et,
    };

    await Promise.all([
      ingest('events_executions', [executionEvent]),
      ingest('events_mentions', mentionEvents),
      ingest('events_citations', citationEvents),
      ingest('events_fanouts', fanoutEvents),
    ]);

    return { ok: true };
  } catch (e) {
    void log.error('failed (non-fatal)', (e as Error).message);
    return { ok: false };
  }
}
