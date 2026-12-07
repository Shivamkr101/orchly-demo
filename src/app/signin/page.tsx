'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuthStore } from '@/stores/auth-store'
import { SignInPage } from '@/components/auth/SignInPage'
import { PageLoader } from '@/components/ui/loading'
import { safeRedirectPath } from '@/lib/security/safe-redirect'

/** ?redirect_to=, only when it is a safe same-origin path (see safeRedirectPath). Defaults to '/'. */
function safeRedirectTarget(): string {
  if (typeof window === 'undefined') return '/'
  return safeRedirectPath(new URLSearchParams(window.location.search).get('redirect_to'))
}

export default function SignIn() {
  const router = useRouter()
  const { user, loading } = useAuthStore()

  useEffect(() => {
    // If user is already authenticated, redirect to home (or a safe ?redirect_to= target).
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

  // Show sign-in page
  return <SignInPage returnTo={safeRedirectTarget()} />
} 