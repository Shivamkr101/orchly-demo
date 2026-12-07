'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useAuthStore } from '@/stores/auth-store'
import { PageLoader } from '@/components/ui/loading'
import { HomePage } from '@/components/HomePage'
import { StandaloneLayout } from '@/components/layout/StandaloneLayout'
import { readOnboardingCache } from '@/lib/onboarding-cache'

function isOnboardingComplete(userId: string, appMetadata: Record<string, unknown> | undefined): boolean {
  return appMetadata?.onboarding_complete === true || readOnboardingCache(userId) === true
}

export default function RootRedirectPage() {
  const router = useRouter()
  const { currentWorkspace, workspaces, loading: workspaceLoading, loadWorkspaces, setCurrentWorkspace } = useWorkspaceStore()
  const { user, loading: authLoading } = useAuthStore()

  // Load workspaces when authenticated
  useEffect(() => {
    if (!authLoading && user) {
      loadWorkspaces()
    }
  }, [user, authLoading, loadWorkspaces])

  // Auto-select first workspace on the root page (no URL slug to resolve from)
  useEffect(() => {
    if (!workspaceLoading && workspaces.length > 0 && !currentWorkspace) {
      setCurrentWorkspace(workspaces[0])
    }
  }, [workspaces, workspaceLoading, currentWorkspace, setCurrentWorkspace])

  // Redirect to sign-in if not authenticated
  useEffect(() => {
    if (!authLoading && !user) {
      router.push('/signin')
    }
  }, [user, authLoading, router])

  // Redirect to workspace if onboarding is complete and workspace is loaded
  useEffect(() => {
    if (!authLoading && user && !workspaceLoading && currentWorkspace?.slug) {
      const complete = isOnboardingComplete(user.id, user.app_metadata)
      if (complete) {
        router.replace(`/${currentWorkspace.slug}`)
      }
    }
  }, [currentWorkspace, user, authLoading, workspaceLoading, router])

  // Show loader only while auth is resolving
  if (authLoading) {
    return <PageLoader message="Authenticating..." />
  }

  // Not authenticated - will redirect to signin
  if (!user) {
    return null
  }

  // Render HomePage wrapped in StandaloneLayout (gives us the sidebar).
  // - If onboarding is incomplete → HomePage shows the onboarding popup as an overlay
  // - If onboarding is complete and workspace loads → useEffect above redirects to workspace
  return (
    <StandaloneLayout activeTab="home" noTopPadding>
      <HomePage />
    </StandaloneLayout>
  )
}
