'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuthStore } from '@/stores/auth-store'
import { ResetPasswordPage } from '@/components/auth/ResetPasswordPage'
import { PageLoader } from '@/components/ui/loading'

export default function ResetPassword() {
  const router = useRouter()
  const { user, loading } = useAuthStore()

  useEffect(() => {
    // If user is already authenticated, redirect to home
    if (!loading && user) {
      router.push('/')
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

  // Show reset password page
  return <ResetPasswordPage />
} 