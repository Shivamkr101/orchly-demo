import { isCloud } from '@/lib/edition';
import { useMemo } from 'react';
import { useSubscriptionData } from './useSubscriptionData';

interface SubscriptionLimits {
  isFreeTrial: boolean;
  planName: string;
  limits: {
    maxWorkspaces: number;
    maxTeamMembers: number;
    maxKeywords: number;
  };
  current: {
    workspaces: number;
    teamMembers: number;
  };
  loading: boolean;
  refresh: () => Promise<void>;
}

export function useSubscriptionLimits(): SubscriptionLimits {
  const subData = useSubscriptionData();

  // Derive limits from the shared subscription data (no extra RPC call)
  const limits: SubscriptionLimits = useMemo(() => {
    if (subData.loading) {
      return {
        isFreeTrial: true,
        planName: 'Free Trial',
        limits: {
          maxWorkspaces: 1,
          maxTeamMembers: 1,
          maxKeywords: 10,
        },
        current: {
          workspaces: 0,
          teamMembers: 0,
        },
        loading: true,
        refresh: async () => {},
      };
    }

    const isFreeTrial = subData.isTrialActive && !subData.hasActiveSubscription;

    return {
      isFreeTrial,
      planName: subData.planName || 'Free Trial',
      limits: {
        // No limit is null: a self-hosted install whose owner set none.
        maxWorkspaces: subData._raw?.plan_max_workspaces ?? (isCloud ? 1 : Infinity),
        maxTeamMembers: Number(subData._raw?.plan_max_team_members || 1),
        maxKeywords: Number(subData._raw?.plan_max_keywords || 10),
      },
      current: {
        workspaces: Number(subData._raw?.current_workspaces_count || 0),
        teamMembers: Number(subData._raw?.current_team_members_count || 0),
      },
      loading: false,
      refresh: async () => {},
    };
  }, [subData]);

  return limits;
}

// Helper functions to check specific limits
export const useCanAddWorkspace = () => {
  const limits = useSubscriptionLimits();
  return !limits.loading && limits.current.workspaces < limits.limits.maxWorkspaces;
};

/** Whether another member fits the plan. Seats are an Orchly Cloud limit; self-hosted installs have none. */
export const useCanAddTeamMember = () => {
  const limits = useSubscriptionLimits();
  if (!isCloud) return true;
  return !limits.loading && limits.current.teamMembers < limits.limits.maxTeamMembers;
};

