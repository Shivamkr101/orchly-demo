'use client'

import { ReactNode, useEffect } from 'react'
import { useAuthStore } from '@/stores/auth-store'
import { initPostHog, identifyUser, resetUser, setUserProperties } from '@/lib/posthog'

interface PostHogProviderProps {
  children: ReactNode
}

/*
 * Initialise when this module loads in the browser, not in an effect. React runs child effects
 * before a parent's, so an init inside this provider's useEffect ran after the pages below it had
 * already painted, and events they sent on their first paint (view_timing) were dropped.
 */
if (typeof window !== 'undefined') initPostHog()

export function PostHogProvider({ children }: PostHogProviderProps) {
  const user = useAuthStore(state => state.user)

  useEffect(() => {
    if (user) {
      // Identify the user with PostHog
      identifyUser(user.id, {
        email: user.email,
        created_at: user.created_at,
        email_confirmed_at: user.email_confirmed_at,
        last_sign_in_at: user.last_sign_in_at
      })

      // Set user properties
      setUserProperties({
        email: user.email,
        user_id: user.id,
        signup_date: user.created_at,
        email_verified: !!user.email_confirmed_at,
        last_login: user.last_sign_in_at
      })
    } else {
      // Reset PostHog when user logs out
      resetUser()
    }
  }, [user])

  return <>{children}</>
} 