// Request counts for the public API and MCP, for /usage and billing. One Redis hash per UTC day,
// a field per (organization, workspace, credential, surface, route), so the flush is one HGETALL.
// Routes count by TEMPLATE (/v1/prompts/{id}), never URL, or every id becomes its own route. MCP
// calls count as surface 'mcp' under the tool name.
import { getRedis } from '@/lib/cache/redis-cache';
import { utcDay } from '@/lib/dates/utc';
import { log } from '@/lib/log';

const USAGE_KEY_PREFIX = 'orchly:api:usage2:';
export const usageKey = (day: string) => `${USAGE_KEY_PREFIX}${day}`;

export interface UsageField {
  organizationId: string;
  workspaceId: string | null;
  apiKeyId: string | null;
  surface: 'rest' | 'mcp';
  route: string;
}

const SEP = '|';

export function encodeField(f: UsageField): string {
  return [f.organizationId, f.workspaceId ?? '', f.apiKeyId ?? '', f.surface, f.route].join(SEP);
}

export function decodeField(s: string): UsageField | null {
  const [organizationId, workspaceId, apiKeyId, surface, ...route] = s.split(SEP);
  if (!organizationId || (surface !== 'rest' && surface !== 'mcp')) return null;
  return { organizationId, workspaceId: workspaceId || null, apiKeyId: apiKeyId || null, surface, route: route.join(SEP) };
}

/** Count one request. Never throws; a lost count must not fail a request. */
export async function recordUsage(f: UsageField): Promise<void> {
  // Requests with no organization (a person with no workspace yet) have nobody to bill.
  if (!f.organizationId) return;
  const redis = getRedis();
  if (!redis) return;
  const key = usageKey(utcDay());
  try {
    const p = redis.pipeline();
    p.hincrby(key, encodeField(f), 1);
    p.expire(key, 60 * 60 * 24 * 8); // a week of slack for the daily flush to catch up
    await p.exec();
  } catch (e) {
    log.warn('usage count failed', { detail: (e as Error)?.message });
  }
}

/** Today's live counts for one organization (the flush only moves completed days). */
export async function todaysUsage(organizationId: string): Promise<Array<UsageField & { count: number }>> {
  const redis = getRedis();
  if (!redis) return [];
  try {
    const all = (await redis.hgetall<Record<string, number>>(usageKey(utcDay()))) ?? {};
    return Object.entries(all)
      .map(([k, v]) => ({ f: decodeField(k), count: Number(v) || 0 }))
      .filter((x): x is { f: UsageField; count: number } => !!x.f && x.f.organizationId === organizationId)
      .map(({ f, count }) => ({ ...f, count }));
  } catch {
    return [];
  }
}
