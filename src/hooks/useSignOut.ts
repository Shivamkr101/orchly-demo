'use client'

import { signOut } from '@/lib/supabase'
import { emitAuthEvent } from '@/lib/auth-events'
import { useAuthStore } from '@/stores/auth-store'
import { useConfirm } from '@/components/ui/confirm-dialog'
import posthog from 'posthog-js'

/**
 * Sign out after a confirmation, then go to the sign-in page. Shared by the sidebar's account menu
 * and Settings > Profile, so both ask the same question and clear the same state.
 */
export function useSignOut(): () => Promise<void> {
  const setUser = useAuthStore((s) => s.setUser)
  const confirm = useConfirm()

  return async () => {
    if (!(await confirm({ title: 'Sign out?', description: 'You will need to sign in again to use Orchly.', action: 'Sign out' }))) return
    try {
      await signOut()
      emitAuthEvent({ type: 'signed-out' })
      setUser(null)
    } catch (error) {
      posthog.captureException(error, { source: 'sign-out' })
    }
    window.location.href = '/signin'
  }
}
