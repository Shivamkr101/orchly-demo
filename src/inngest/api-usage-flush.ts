// Daily flush of completed days' API and MCP request counts from Redis to api_usage_daily, so
// GET /v1/usage has history and billing a durable record (today's counts stay in Redis).
// Each day's write SETS the row to the day's total, so a re-run, or a run that died between the
// write and the delete, never double-counts. A day's hash is deleted only after its write lands.
import { inngest } from './client';
import { getRedis } from '@/lib/cache/redis-cache';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { decodeField, usageKey } from '@/lib/api/usage';
import { utcDaysAgo } from '@/lib/dates/utc';

const LOOKBACK_DAYS = 7;
const CHUNK = 500;

export const apiUsageFlush = inngest.createFunction(
  { id: 'api-usage-flush', name: 'API usage flush (Redis to Postgres)', concurrency: { limit: 1 } },
  { cron: 'TZ=UTC 15 0 * * *' },
  async ({ step }) => {
    const redis = getRedis();
    if (!redis) return { skipped: 'upstash_not_configured' };

    const days = Array.from({ length: LOOKBACK_DAYS }, (_, i) => utcDaysAgo(i + 1)).reverse();
    const flushed: Record<string, number> = {};

    for (const day of days) {
      flushed[day] = await step.run(`flush-${day}`, async () => {
        const all = (await redis.hgetall<Record<string, number>>(usageKey(day))) ?? {};
        const rows = Object.entries(all).flatMap(([field, count]) => {
          const f = decodeField(field);
          return f ? [{ organization_id: f.organizationId, workspace_id: f.workspaceId ?? '', api_key_id: f.apiKeyId ?? '', surface: f.surface, route: f.route, day, request_count: Number(count) || 0 }] : [];
        });
        if (!rows.length) return 0;
        const db = getSupabaseAdmin();
        for (let i = 0; i < rows.length; i += CHUNK) {
          const { error } = await (db.rpc as any)('api_usage_record_day', { p_rows: rows.slice(i, i + CHUNK) });
          // Leave the hash for the next run; the write is idempotent, so retrying is safe.
          if (error) throw new Error(`api_usage_record_day failed for ${day}: ${error.message}`);
        }
        await redis.del(usageKey(day));
        return rows.length;
      });
    }
    return { flushed };
  },
);
