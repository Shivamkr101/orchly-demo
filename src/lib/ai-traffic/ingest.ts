/**
 * AI-traffic writes to Tinybird. The track endpoint appends one event per accepted visit; there is
 * no scheduler and no Postgres copy.
 */
import { ingest } from '@/lib/analytics/write';
import { toTbDateTime, type AiTrafficEvent } from '@/lib/tinybird/events';
import { noteTrafficIngest } from './freshness';

/** A visit as the track pipeline computes it, before it is shaped into the datasource row. */
export interface TrackedVisit {
  workspace_id: string;
  integration_id: string;
  visited_at: Date;
  page_path: string;
  page_url: string;
  visitor_type: string;
  bot_platform: string | null;
  bot_name: string | null;
  bot_type: string;
  country: string | null;
  /** Usually a number; a sender may post anything, and a non-number is stored as 0. */
  status_code: unknown;
  referrer: string;
  ip_hash: string | null;
  user_agent: string;
  device_type?: string;
  response_time_ms?: number;
  bot_verification?: string;
}

/**
 * Append visit events to Tinybird (no-op on empty), then retire the cached AI Traffic views of the
 * workspaces they belong to (throttled, see freshness.ts). The track route runs this inside after().
 */
export async function ingestVisits(rows: AiTrafficEvent[]): Promise<void> {
  if (!rows.length) return;
  await ingest('ai_traffic_events', rows);
  await noteTrafficIngest(rows.map((r) => r.workspace_id));
}

export function toAiTrafficEvent(v: TrackedVisit): AiTrafficEvent {
  return {
    workspace_id: String(v.workspace_id ?? ''),
    integration_id: String(v.integration_id ?? ''),
    visited_at: toTbDateTime(new Date(v.visited_at ?? Date.now())),
    page_path: v.page_path ?? '',
    page_url: v.page_url ?? '',
    visitor_type: v.visitor_type ?? 'unknown',
    bot_platform: v.bot_platform ?? '',
    bot_name: v.bot_name ?? '',
    bot_type: v.bot_type ?? '',
    country: v.country ?? '',
    device_type: v.device_type ?? '',
    status_code: typeof v.status_code === 'number' && Number.isFinite(v.status_code) ? v.status_code : 0,
    referrer: v.referrer ?? '',
    ip_hash: v.ip_hash ?? '',
    user_agent: v.user_agent ?? '',
    response_time_ms: typeof v.response_time_ms === 'number' && Number.isFinite(v.response_time_ms) ? v.response_time_ms : 0,
    bot_verification: v.bot_verification ?? '',
    ingested_at: toTbDateTime(new Date()),
  };
}
