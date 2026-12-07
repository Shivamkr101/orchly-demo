'use client'
import { CheckIcon, XMarkIcon } from '@heroicons/react/24/outline'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth-store'
import { trackEvent } from '@/lib/posthog'
import { emitAuthEvent } from '@/lib/auth-events'
import { AuthShell } from '@/components/auth/AuthShell'
import { PageLoader } from '@/components/ui/loading'
import { Spinner } from '@/components/ui/spinner'
import { takeReturnPath } from '@/lib/auth/return-path'

function AuthCallbackContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { setUser } = useAuthStore()
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading')
  const [errorMessage, setErrorMessage] = useState<string>('')

  useEffect(() => {
    const handleCallback = async () => {
      try {
        const code = searchParams.get('code')
        const state = searchParams.get('state')
        const error = searchParams.get('error')
        const errorDescription = searchParams.get('error_description')

        // Handle OAuth errors (user cancelled, etc.)
        if (error) {
          setErrorMessage(errorDescription || 'Authentication failed')
          setStatus('error')
          setTimeout(() => router.push('/signin'), 3000)
          return
        }

        if (!code) {
          throw new Error('No authorization code received')
        }

        // The server redeems the code only if `state` matches the signed cookie this browser got
        // when sign-in started (login CSRF), then creates the session.
        const response = await fetch('/api/auth/google/callback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, state })
        })

        if (!response.ok) {
          const errorData = await response.json()
          throw new Error(errorData.error || 'Failed to complete authentication')
        }

        const { session, user } = await response.json()

        if (!session || !user) {
          throw new Error('No session or user data received')
        }

        await supabase.auth.setSession({
          access_token: session.access_token,
          refresh_token: session.refresh_token
        })

        setUser(user)
        trackEvent.userSignedIn({
          method: 'google',
          user_id: user.id,
          email: user.email || undefined
        })

        setStatus('success')

        // An account created in the last minute is a signup, which goes to onboarding.
        const createdAt = new Date(user.created_at)
        const now = new Date()
        const timeDiff = now.getTime() - createdAt.getTime()
        const isNewUser = timeDiff < 60000

        if (isNewUser && user.email) {
          emitAuthEvent({ type: 'signed-up', userId: user.id, email: user.email, method: 'google' })
        }

        // Long enough to read the success message.
        setTimeout(() => {
          if (isNewUser) {
            localStorage.setItem('needs_onboarding', 'true')
          }
          router.push(takeReturnPath())
        }, 1500)

      } catch (error) {
        setErrorMessage(error instanceof Error && error.message ? error.message : 'Authentication failed')
        setStatus('error')
        setTimeout(() => router.push('/signin?error=auth_failed'), 3000)
      }
    }

    handleCallback()
  }, [router, searchParams, setUser])

  if (status === 'success') {
    return <AuthShell icon={CheckIcon} tone="green" title="Welcome to Orchly!" description="Successfully signed in. Redirecting..." />
  }

  if (status === 'error') {
    return (
      <AuthShell icon={XMarkIcon} tone="red" title="Authentication failed" description={errorMessage || 'Something went wrong'}>
        <p className="text-center text-sm text-muted-foreground">Redirecting to sign in page...</p>
      </AuthShell>
    )
  }

  return (
    <AuthShell title="Completing sign-in..." description="Securely connecting your account">
      <Spinner className="self-center" />
    </AuthShell>
  )
}

export default function AuthCallback() {
  return (
    <Suspense fallback={<PageLoader />}>
      <AuthCallbackContent />
    </Suspense>
  )
}
