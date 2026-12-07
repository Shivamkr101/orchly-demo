import { isCloud } from '@/lib/edition';
import { useSubscriptionData } from './useSubscriptionData';
import {
  canAccessFeature,
  plansThatUnlock,
  FEATURE_ENTITLEMENTS,
  type FeatureKey,
  type FeatureEntitlement,
} from '@/lib/entitlements/features';

// Dev preview override
// Lets you preview the upgrade/gate UI even on a high plan. Only ever RESTRICTS your own view
// (never unlocks), so it's harmless in any environment. From the browser console:
//   previewGate('shopping')   force the upgrade screen for Shopping
//   previewGate('all')        force it for every gated feature
//   clearGate()               remove the override
// (or set localStorage 'orchly_force_gate' = 'shopping' | 'all' directly, then reload)
const FORCE_GATE_KEY = 'orchly_force_gate';

function forcedGateSet(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(FORCE_GATE_KEY) || '';
    return new Set(raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  } catch {
    return new Set();
  }
}

type GateWindow = Window & { previewGate?: (feature?: string) => void; clearGate?: () => void };

if (typeof window !== 'undefined' && !(window as GateWindow).previewGate) {
  const w = window as GateWindow;
  w.previewGate = (feature: string = 'all') => {
    window.localStorage.setItem(FORCE_GATE_KEY, String(feature));
    window.location.reload();
  };
  w.clearGate = () => {
    window.localStorage.removeItem(FORCE_GATE_KEY);
    window.location.reload();
  };
}

export interface FeatureAccess {
  /** Still resolving the workspace's plan — render nothing / a skeleton, don't flash the gate. */
  loading: boolean;
  /** Whether the current plan unlocks the feature. `false` while loading. */
  allowed: boolean;
  /** Current plan display name (e.g. "Essential", "Free Trial"). */
  planName: string;
  /** Plans that unlock this feature (e.g. ["Pro", "Business", "Agency"]). */
  requiredPlans: string[];
  /** Static entitlement metadata (label, tagline, highlights). */
  feature: FeatureEntitlement;
}

/**
 * Gate a feature behind a plan tier. Reads the workspace plan from the shared, cached subscription
 * hook (no extra RPC), then checks it against the entitlements config (single source of truth).
 */
export function useFeatureAccess(feature: FeatureKey): FeatureAccess {
  const sub = useSubscriptionData();
  const forced = forcedGateSet();
  const isForced = forced.has(feature) || forced.has('all');
  // Forced gates show at once; a self-hosted install has no plan to wait for.
  const loading = !isForced && isCloud && sub.loading;
  return {
    loading,
    allowed: !isForced && !loading && canAccessFeature(sub.planName, feature),
    planName: sub.planName,
    requiredPlans: plansThatUnlock(feature),
    feature: FEATURE_ENTITLEMENTS[feature],
  };
}
