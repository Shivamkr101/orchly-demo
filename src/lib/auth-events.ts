/**
 * Account events in the browser, for listeners outside the auth flow (Orchly Cloud's attribution
 * registers one from ee/). A listener that throws never breaks signing up or out.
 */
import { createRegistry } from '@/lib/edition/registry';

export type AuthEvent =
  | { type: 'signed-up'; userId: string; email: string; method: 'password' | 'google'; fullName?: string }
  | { type: 'signed-out' };

export const authEventListeners = createRegistry<(event: AuthEvent) => void>();

export function emitAuthEvent(event: AuthEvent): void {
  for (const listener of authEventListeners.list()) {
    try {
      listener(event);
    } catch {
      // Tracking is never worth a failed sign-up.
    }
  }
}
