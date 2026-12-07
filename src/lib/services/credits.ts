/**
 * The credit gate. Every path that spends money checks here BEFORE the vendor call, never after:
 * debiting after the fact can only report a loss, never prevent one. Exempt on purpose: quota-funded
 * and free features, running commitments (reply polling and link checks on a campaign already
 * sending), and a run that overruns its hold, which is charged in full and still finishes.
 */
import { isCloud } from '@/lib/edition';
import { USAGE_FEATURES, type UsageFeature } from './usage-features';
import { CHAT_TURN_ESTIMATE } from './credit-pricing';
import { log } from '@/lib/log';
import type { Db } from '@/lib/supabase/db';

/**
 * Thrown when an organization cannot cover the work it asked for.
 *
 * A typed error rather than a generic failure, so every layer can render it properly: the API turns
 * it into HTTP 402 with the shortfall, the browser into a toast with a top-up link, and an Inngest
 * function into a refusal that does not retry — retrying a payment problem just burns the queue.
 */
export class InsufficientCreditsError extends Error {
  readonly code = 'INSUFFICIENT_CREDITS' as const;
  constructor(
    readonly needed: number,
    readonly available: number,
    readonly organizationId: string,
  ) {
    super(`Insufficient credits: need ${needed}, ${available} available`);
    this.name = 'InsufficientCreditsError';
  }
}

export function isInsufficientCredits(e: unknown): e is InsufficientCreditsError {
  return (
    e instanceof InsufficientCreditsError ||
    (typeof e === 'object' && e !== null && 'code' in e && e.code === 'INSUFFICIENT_CREDITS') ||
    // An error that crossed a serialization boundary keeps only its message.
    (e instanceof Error && e.message.includes('INSUFFICIENT_CREDITS'))
  );
}

export interface CreditStatus {
  granted: number;
  used: number;
  held: number;
  available: number;
  monthlyCredits: number;
  pctUsed: number;
  /**
   * Whether this org has EVER been granted credits. Informational only, never a bypass.
   *
   * The hourly plan-credit scheduler provisions every paying subscription, so "never granted"
   * means "not entitled" (no plan, a lapsed trial, a failed payment). Treating it as unlimited would
   * let a past-due account spend credits it never paid for.
   */
  hasGrants: boolean;
}

/** The org's credit position. Pooled across every workspace it owns. */
export async function getCreditStatus(
  db: Db,
  organizationId: string,
): Promise<CreditStatus | null> {
  const { data, error } = await db.rpc('get_credit_status', { p_org_id: organizationId });
  if (error || !data?.length) return null;
  const r = data[0];
  return {
    granted: Number(r.granted ?? 0),
    used: Number(r.used ?? 0),
    held: Number(r.held ?? 0),
    available: Number(r.available ?? 0),
    monthlyCredits: Number(r.monthly_credits ?? 0),
    pctUsed: Number(r.pct_used ?? 0),
    hasGrants: r.has_grants === true,
  };
}

/**
 * Whether a feature is billed at all. Quota and free features never consult the balance, and outside
 * Orchly Cloud nothing does: self-hosted operators pay their vendors directly.
 */
export function isBillable(feature: UsageFeature): boolean {
  if (!isCloud) return false;
  return USAGE_FEATURES[feature]?.funding === 'credits';
}

/**
 * Refuse the work if the org cannot cover it.
 *
 * Use for short synchronous work with no run id to hold against — one image, one enrichment, one
 * chat turn about to open a stream. A long agent run is charged turn by turn with `chargeRunUsage`.
 */
export async function requireCredits(
  db: Db,
  organizationId: string,
  feature: UsageFeature,
  estimate: number,
): Promise<void> {
  if (!isBillable(feature) || estimate <= 0) return;
  const status = await getCreditStatus(db, organizationId);
  // A failed lookup is an availability problem, not a billing decision: let the work through and
  // let metering record it. An organization with no credits is refused like any other.
  if (!status) return;
  if (status.available < estimate) {
    throw new InsufficientCreditsError(estimate, status.available, organizationId);
  }
}

/** The pre-flight estimate for one chat turn. */
export const CHAT_TURN_COST = CHAT_TURN_ESTIMATE;

export interface RunCharge {
  /** Credits charged by this call. */
  charged: number;
  /** Everything the run has spent so far, charged or not. */
  runTotal: number;
  /** The organization's balance after this charge. */
  available: number;
  /** Whether the org has ever been granted credits. Informational; an empty balance stops a run either way. */
  hasGrants: boolean;
}

/**
 * Charge a run for whatever it has spent that is not charged yet, and report the balance after.
 *
 * WHY PER TURN, NOT A RESERVATION
 *
 * Reserving the worst case (1,688 credits) up front would refuse real work: an org with 1,139
 * credits, more than any finished article has ever cost, could not start one. Charged after every
 * turn, the balance is always current, the next run's check sees real spending (so two parallel runs
 * cannot spend the same balance), and the most a run can overdraw is the one turn in flight.
 *
 * Delta-based in `charge_run_usage` (sum of the run's usage_events minus what the ledger already
 * debited), so a retried or replayed turn charges nothing twice. It also closes any hold an older run
 * left open. A failure is logged and returns null: the run continues and the
 * next turn's charge picks up the difference.
 */
export async function chargeRunUsage(
  db: Db,
  args: { runId: string; organizationId: string; workspaceId?: string | null },
): Promise<RunCharge | null> {
  if (!isCloud) return null;
  const { data, error } = await db.rpc('charge_run_usage', {
    p_run_id: args.runId,
    p_org_id: args.organizationId,
    p_workspace_id: args.workspaceId ?? undefined,
  });
  if (error) {
    void log.error('run charge failed', error);
    return null;
  }
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  if (!row) return null;
  return {
    charged: Number(row.charged ?? 0),
    runTotal: Number(row.run_total ?? 0),
    available: Number(row.available ?? 0),
    hasGrants: row.has_grants === true,
  };
}
