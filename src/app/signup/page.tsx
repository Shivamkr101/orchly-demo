'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuthStore } from '@/stores/auth-store'
import { SignUpPage } from '@/components/auth/SignUpPage'
import { PageLoader } from '@/components/ui/loading'
import { safeRedirectPath } from '@/lib/security/safe-redirect'

/** ?redirect_to=, only when it is a safe same-origin path. Defaults to '/'. */
function safeRedirectTarget(): string {
  if (typeof window === 'undefined') return '/'
  return safeRedirectPath(new URLSearchParams(window.location.search).get('redirect_to'))
}

export default function SignUp() {
  const router = useRouter()
  const { user, loading } = useAuthStore()

  useEffect(() => {
    // Already signed in: go on to the safe ?redirect_to= target, or home.
    if (!loading && user) {
      router.push(safeRedirectTarget())
    }
  }, [user, loading, router])

  // Show loading while checking auth state
  if (loading) {
    return <PageLoader message="Checking authentication" />
  }

  // If user is authenticated, don't render anything (will redirect)
  if (user) {
    return null
  }

  // Show sign-up page
  return <SignUpPage returnTo={safeRedirectTarget()} />
} 