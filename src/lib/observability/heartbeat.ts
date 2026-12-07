/**
 * Better Stack heartbeats (docs/platform/observability.md): a cron job pings after a successful run,
 * and Better Stack alerts when pings stop. BETTERSTACK_HEARTBEATS maps Inngest function id to
 * heartbeat URL, so adding one is an env change; it is set in Production only, so Preview and local
 * runs never report.
 */
import { log } from '@/lib/log';

const logger = log.child({ source: 'heartbeat' });

let parsed: Record<string, string> | null = null;

function heartbeatUrls(): Record<string, string> {
  if (parsed) return parsed;
  try {
    const raw = JSON.parse(process.env.BETTERSTACK_HEARTBEATS || '{}');
    parsed = raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
  } catch {
    logger.warn('BETTERSTACK_HEARTBEATS is not valid JSON');
    parsed = {};
  }
  return parsed;
}

export function hasHeartbeat(jobId: string): boolean {
  return typeof heartbeatUrls()[jobId] === 'string';
}

/** Ping a job's heartbeat. No-ops for an unmapped job and never throws: monitoring must not fail the job. */
export async function pingHeartbeat(jobId: string): Promise<void> {
  const url = heartbeatUrls()[jobId];
  if (!url) return;
  try {
    await fetch(url, { method: 'GET', signal: AbortSignal.timeout(5000) });
  } catch (error) {
    logger.warn('ping failed', { jobId, error: (error as Error)?.message });
  }
}
