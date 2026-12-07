/**
 * Tracking mode decides whether recurring background work runs for a workspace. `paused` skips the
 * crons but still runs one-time onboarding scans and explicit user actions. On Orchly Cloud,
 * sync_workspace_tracking_for_billing (pg_cron and the Polar webhook) pauses cancelled or
 * never-subscribed orgs. TypeScript crons filter below.
 */
import type { Db } from '@/lib/supabase/db';
import { log } from '@/lib/log';

/**
 * Narrow a list of workspace ids to the ones with recurring tracking enabled.
 *
 * Fails CLOSED on a query error: a database blip must not turn into a fan-out across every
 * paused workspace, which is exactly the bill this flag exists to prevent. A skipped cron
 * cycle costs one day of freshness; a wrong-way failure costs money on every paused workspace.
 */
export async function filterTrackableWorkspaces(
  db: Db,
  workspaceIds: string[],
): Promise<string[]> {
  const ids = Array.from(new Set(workspaceIds.filter(Boolean)));
  if (ids.length === 0) return [];

  const { data, error } = await db
    .from('workspaces')
    .select('id')
    .in('id', ids)
    .eq('tracking_mode', 'live');

  if (error) {
    void log.error('Failed to resolve tracking_mode, skipping this cycle', error);
    return [];
  }

  const live = new Set((data ?? []).map((r: { id: string }) => r.id));
  const skipped = ids.length - live.size;
  if (skipped > 0) {
    log.info(`Skipping ${skipped}/${ids.length} workspace(s) with tracking paused`);
  }
  // Preserve caller ordering rather than the DB's.
  return ids.filter((id) => live.has(id));
}

/**
 * Single-workspace check, for per-workspace executors that receive an event rather than
 * selecting their own work. Fails closed for the same reason as above.
 */
export async function isWorkspaceTrackable(
  db: Db,
  workspaceId: string,
): Promise<boolean> {
  if (!workspaceId) return false;

  const { data, error } = await db
    .from('workspaces')
    .select('tracking_mode')
    .eq('id', workspaceId)
    .maybeSingle();

  if (error) {
    void log.error('Failed to read tracking_mode, treating as paused', error);
    return false;
  }
  return data?.tracking_mode === 'live';
}
