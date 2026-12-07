'use client'

import '@edition/client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from '@/components/ui/toast'
import { ReactNode, useEffect } from 'react'
import { useAuthStore } from '@/stores/auth-store'
import { OrganicProvider } from '@/contexts/OrganicContext'
import { PostHogProvider } from '@/components/providers/PostHogProvider'
import { ConfirmProvider } from '@/components/ui/confirm-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { rootServicesSlot } from '@/components/layout/slots'

import { supabase } from '@/lib/supabase'
import { persistQueries, clearPersistedQueries } from '@/lib/query-persist'

// Create a client
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes
      refetchOnWindowFocus: false, // Prevent refetch on tab focus
      // Never retry deterministic client errors: a 404 "not connected" retried 3x with backoff is
      // a ~10s hang. Retry only server and network errors.
      retry: (failureCount: number, error: unknown) => {
        const status = (error as { status?: number })?.status;
        if (typeof status === 'number' && status >= 400 && status < 500) return false;
        return failureCount < 2;
      },
    },
  },
})

// Dashboard results survive a reload in this tab (see query-persist.ts); a sign-out, from any path,
// drops them along with everything already in memory.
persistQueries(queryClient)
if (typeof window !== 'undefined') {
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') { clearPersistedQueries(); queryClient.clear() }
    // Signing in inside this tab (no reload) arms the cache for whoever just signed in.
    if (event === 'SIGNED_IN') persistQueries(queryClient)
  })
}

export function Providers({ children }: { children: ReactNode }) {
  const initialize = useAuthStore(state => state.initialize)

  useEffect(() => {
    initialize()
  }, [initialize])

  return (
    <QueryClientProvider client={queryClient}>
      <PostHogProvider>
        <OrganicProvider>
          <ConfirmProvider>
            {/*
              * The app-wide tooltip context that ui/tooltip.tsx already documents as living here
              * and did not. Every screen got away with it because Sidebar mounts its own, so
              * anything inside the workspace shell worked; anything rendered as a sibling of the
              * shell did not. The onboarding flow is exactly that (OnboardingGuard sits at the root
              * layout, outside the sidebar), so a tooltip on its subscription step threw
              * "`Tooltip` must be used within `TooltipProvider`" and took the step down with it.
              * Sidebar and CreditCost keep their own: those set deliberate delays (0 and 200ms).
              */}
            <TooltipProvider>
              {children}
              <Toaster />
              <rootServicesSlot.Render />
            </TooltipProvider>
          </ConfirmProvider>
        </OrganicProvider>
      </PostHogProvider>
    </QueryClientProvider>
  )
} 