/**
 * Whether the signed-in person's organization finished onboarding, cached in localStorage for five
 * minutes so a page load does not wait on the database, and copied into their JWT once it is done.
 */
import posthog from 'posthog-js';
import { supabase } from './supabase';

const KEY = 'orchly_onboarding_status';
const MAX_AGE_MS = 5 * 60 * 1000;

type Cached = { isComplete: boolean; userId: string; timestamp: number };

/** The cached answer for this person, or null when there is none or it is stale. */
export function readOnboardingCache(userId: string): boolean | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Cached | null;
    if (c?.userId === userId && Date.now() - c.timestamp < MAX_AGE_MS) return c.isComplete;
  } catch {
    // Unreadable cache: the caller asks the database.
  }
  return null;
}

export function writeOnboardingCache(userId: string, isComplete: boolean): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ isComplete, userId, timestamp: Date.now() } satisfies Cached));
  } catch {
    // Storage full or disabled: the next load asks the database again.
  }
}

/**
 * Records completion in the person's JWT, so later sessions skip the check entirely, and refreshes
 * the session to pick it up. Best effort: a failure only costs a database check on the next load.
 */
export async function markOnboardingComplete(userId: string): Promise<void> {
  writeOnboardingCache(userId, true);
  const { error } = await supabase.rpc('update_user_onboarding_metadata', {
    p_user_id: userId,
    p_onboarding_complete: true,
  });
  if (error) {
    posthog.captureException(new Error(error.message), { source: 'onboarding-metadata' });
    return;
  }
  await supabase.auth.refreshSession();
}
