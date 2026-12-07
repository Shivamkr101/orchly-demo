/**
 * The state of one connected analytics source, derived in ONE place from the sync bookkeeping, since
 * a zero can mean zero, syncing, never synced, a dead connection or a stale cache. The scheduler
 * reads GIVE_UP_AFTER_FAILURES from here, so "we stopped trying" and "we told the customer we stopped
 * trying" cannot drift apart.
 */

/**
 * How many consecutive failures, with no successful sync ever, before we stop re-queueing a source.
 * Read by gsc-sync.ts / ga4-tinybird-sync.ts to decide what to skip, and by deriveSyncState() to
 * decide what to tell the customer. A brand-new source is still allowed a long run of transient
 * failures; this only catches the permanently broken ones.
 */
export const GIVE_UP_AFTER_FAILURES = 20;

/** Days without a successful sync before a previously-working source counts as stale. */
const STALE_AFTER_DAYS = 3;

type SyncState =
  | 'not_connected' // nothing configured for this source
  | 'syncing'       // connected, first pull still running
  | 'broken'        // we cannot read it, and only the customer can fix that
  | 'stale'         // we have data, but the last successful sync is too old to pass as current
  | 'live';         // synced recently, numbers can be trusted

export interface SourceSync {
  state: SyncState;
  /** ISO timestamp of the last successful sync, or null if it has never succeeded. */
  lastSyncedAt: string | null;
  /** One sentence for the customer. Null when there is nothing worth saying (state 'live'). */
  message: string | null;
  /** True when the fix is the customer re-authorising the account. */
  needsReconnect: boolean;
}

export interface SyncStatusRow {
  last_successful_sync?: string | null;
  consecutive_failures?: number | null;
  error_message?: string | null;
}

/**
 * Google says "you do not have permission" in a few shapes. Any of them means re-auth, not retry.
 * Matched on the recorded error string because that is all the bookkeeping row keeps.
 */
function isAuthFailure(error: string | null | undefined): boolean {
  if (!error) return false;
  return /\b(401|403)\b|insufficient permission|permission for site|invalid_grant|unauthorized|must reconnect/i.test(error);
}

const daysSince = (iso: string): number => (Date.now() - new Date(iso).getTime()) / 86_400_000;

export function deriveSyncState(
  connected: boolean,
  row: SyncStatusRow | null | undefined,
  label: string,
): SourceSync {
  if (!connected) {
    return { state: 'not_connected', lastSyncedAt: null, message: null, needsReconnect: false };
  }

  const lastSyncedAt = row?.last_successful_sync ?? null;
  const failures = row?.consecutive_failures ?? 0;
  const error = row?.error_message ?? null;
  const authFailed = isAuthFailure(error);

  // Never synced. Either we are still working on the first pull, or we never will be.
  if (!lastSyncedAt) {
    if (authFailed || failures >= GIVE_UP_AFTER_FAILURES) {
      return {
        state: 'broken',
        lastSyncedAt: null,
        message: authFailed
          ? `We do not have permission to read your ${label} data. Reconnect the account to grant access.`
          : `We could not pull your ${label} data after ${failures} attempts. Reconnect the account to try again.`,
        needsReconnect: true,
      };
    }
    return { state: 'syncing', lastSyncedAt: null, message: null, needsReconnect: false };
  }

  // It has worked before. Anything wrong now is degradation, not a blank slate: show the numbers we
  // have and say how old they are, rather than hiding a working dashboard behind an error.
  if (authFailed) {
    return {
      state: 'stale',
      lastSyncedAt,
      message: `${label} access stopped working, so these numbers have not updated since ${formatDay(lastSyncedAt)}. Reconnect the account to resume.`,
      needsReconnect: true,
    };
  }

  /*
   * Staleness is judged on AGE alone, not on the failure counter. A daily window fans out several
   * jobs and one of them failing is ordinary noise: flagging a source that successfully synced today
   * as "not current" is a false alarm, and false alarms are how a banner earns being ignored.
   */
  const age = daysSince(lastSyncedAt);
  if (age > STALE_AFTER_DAYS) {
    return {
      state: 'stale',
      lastSyncedAt,
      message:
        `These ${label} numbers were last updated ${formatDay(lastSyncedAt)}.` +
        (failures > 0 ? ' We are retrying.' : ''),
      needsReconnect: false,
    };
  }

  return { state: 'live', lastSyncedAt, message: null, needsReconnect: false };
}

/** "on 29 Aug" / "today" / "yesterday" — short enough to sit inside a sentence. */
function formatDay(iso: string): string {
  const age = daysSince(iso);
  if (age < 1) return 'today';
  if (age < 2) return 'yesterday';
  return `on ${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}
