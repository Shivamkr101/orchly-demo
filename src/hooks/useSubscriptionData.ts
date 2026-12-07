import { useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useWorkspaceStore } from '@/stores/workspace-store';
import type { Database } from '@/types/database';

/**
 * Shared hook for organization subscription data (plan, credits, prompt usage, trial).
 *
 * One React Query entry per organization, ['subscription', orgId], shared by every consumer and
 * persisted for the tab (src/lib/query-persist.ts), so a returning user's plan gates resolve on the
 * first render instead of starting in a loading state. It is revalidated in the background.
 */

const subscriptionQueryKey = (orgId: string | null) => ['subscription', orgId] as const;

// Plan changes are billing events and rare; 30s keeps the plan fresh and bounds background refetches.
const SUBSCRIPTION_STALE_MS = 30_000;

// The client the hooks are mounted under, so refreshSubscriptionData can be called from plain code.
let lastClient: QueryClient | null = null;

/** Has every consumer read the subscription again, e.g. after adding prompts. */
export function refreshSubscriptionData() {
  void lastClient?.invalidateQueries({ queryKey: ['subscription'] });
}

/** One row of get_organization_subscription_data, with the live credit balance merged on. */
type SubscriptionRow = Database['public']['Functions']['get_organization_subscription_data']['Returns'][number] & {
  credits_granted: number;
  credits_spent: number;
  credits_available: number;
};

async function fetchSubscriptionData(orgId: string): Promise<SubscriptionRow | null> {
  const [subRes, creditRes] = await Promise.all([
    supabase.rpc('get_organization_subscription_data', { p_organization_id: orgId }),
    // The live balance. Separate from the subscription row because grants, holds and debits move
    // between renewals while the plan does not.
    supabase.rpc('get_credit_status', { p_org_id: orgId }),
  ]);

  if (subRes.error || !subRes.data?.length) return null;

  const credit = creditRes.data?.[0] ?? null;
  return {
    ...subRes.data[0],
    credits_granted: Number(credit?.granted ?? 0),
    credits_spent: Number(credit?.used ?? 0),
    credits_available: Number(credit?.available ?? 0),
  };
}

interface SubscriptionData {
  /*
   * Credits, pooled across every workspace in the ORGANIZATION.
   *
   * Org-level, not workspace-level: the plan is sold per organization, the tracked-prompt limit
   * already works that way, and a per-workspace pool would strand credits in whichever site
   * happened to be quiet that month. Real orgs here run up to four workspaces on one subscription.
   */
  creditsUsed: number;
  creditLimit: number;
  creditsAvailable: number;
  usagePercentage: number;
  // Prompts
  promptsUsed: number;
  promptLimit: number;
  promptUsagePercentage: number;
  // Plan
  planName: string;
  // Trial
  isTrialActive: boolean;
  trialDaysRemaining: number;
  trialEndsAt: string | null;
  hasActiveSubscription: boolean;
  shouldRedirectToBilling: boolean;
  // State
  loading: boolean;
  // Raw RPC result for consumers that need extra fields (e.g. useSubscriptionLimits)
  _raw: SubscriptionRow | null;
}

const EMPTY: SubscriptionData = {
  creditsUsed: 0,
  creditLimit: 0,
  creditsAvailable: 0,
  usagePercentage: 0,
  promptsUsed: 0,
  promptLimit: 15,
  promptUsagePercentage: 0,
  planName: 'No Plan',
  isTrialActive: false,
  trialDaysRemaining: 0,
  trialEndsAt: null,
  hasActiveSubscription: false,
  shouldRedirectToBilling: false,
  loading: false,
  _raw: null,
};

function derive(result: SubscriptionRow): SubscriptionData {
  // Granted, not the plan's headline number: top-ups and promos add to what is actually
  // available, and showing the plan figure would under-report a customer who bought more.
  const creditsUsed = Number(result.credits_spent || 0);
  const creditsAvailable = Number(result.credits_available || 0);
  const creditLimit = Number(result.credits_granted || result.plan_monthly_credit_limit || 0);
  const promptsUsed = Number(result.prompts_used_total || 0);
  const promptLimit = Number(result.plan_ai_visibility_prompt_limit || 15);

  // Trial calculation
  const trialEndsAt = result.trial_ends_at || null;
  let isTrialActive = false;
  let trialDaysRemaining = 0;
  if (trialEndsAt) {
    const endsAt = new Date(trialEndsAt);
    trialDaysRemaining = Math.max(0, Math.ceil((endsAt.getTime() - Date.now()) / 86400000));
    isTrialActive = trialDaysRemaining > 0;
  }

  const hasActiveSubscription = !!result.subscription_status && result.subscription_status === 'active';

  return {
    creditsUsed,
    creditLimit,
    creditsAvailable,
    usagePercentage: Math.round((creditsUsed / (creditLimit || 1)) * 100),
    promptsUsed,
    promptLimit,
    promptUsagePercentage: Math.round((promptsUsed / (promptLimit || 1)) * 100),
    planName: result.plan_name || 'No Plan',
    isTrialActive,
    trialDaysRemaining,
    trialEndsAt,
    hasActiveSubscription,
    shouldRedirectToBilling: !hasActiveSubscription && !isTrialActive,
    loading: false,
    _raw: result,
  };
}

export function useSubscriptionData(): SubscriptionData {
  const orgId = useWorkspaceStore((s) => s.currentWorkspace?.organization_id) || null;
  lastClient = useQueryClient();

  const { data, isPending } = useQuery({
    queryKey: subscriptionQueryKey(orgId),
    queryFn: () => fetchSubscriptionData(orgId!),
    enabled: !!orgId,
    staleTime: SUBSCRIPTION_STALE_MS,
  });

  // Loading only while there is truly nothing to show: a cached or restored value paints at once.
  const loading = !!orgId && data === undefined && isPending;
  return useMemo(
    () => (data ? derive(data) : { ...EMPTY, loading }),
    [data, loading],
  );
}
