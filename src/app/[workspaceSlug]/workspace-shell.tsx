'use client'

import React, { useEffect, useState } from 'react'
import { useParams, usePathname, useRouter } from 'next/navigation'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useAuthStore } from '@/stores/auth-store'
import { AppSidebar } from '@/components/layout/AppSidebar'
import { MainLayout } from '@/components/layout/MainLayout'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { HeaderProvider } from '@/contexts/HeaderContext'
import { LayoutProvider, useLayoutContext } from '@/contexts/LayoutContext'
import { PageLoader, PageError } from '@/components/ui/loading'
import { shellPanelSlot } from '@/components/layout/slots'
import type { User } from '@supabase/supabase-js'
import type { BootUser, BootWorkspace } from '@/lib/workspace-boot'

type ShellProps = {
  children: React.ReactNode
  /** Session + workspaces resolved server-side; null/empty when the server could not verify the token. */
  bootUser: BootUser | null
  bootWorkspaces: BootWorkspace[]
  workspaceSlug: string
}

/**
 * Client half of the workspace layout. The server layout verifies the session and loads the
 * workspace list in one query; this seeds the client stores from that payload BEFORE first
 * paint, so the auth/workspace loaders (four serial client round trips) only run in the
 * fallback case where the server could not verify the token.
 */
export function WorkspaceShellClient({ children, bootUser, bootWorkspaces, workspaceSlug }: ShellProps) {
  // Lazy initializer: runs exactly once, during the first render, before children mount.
  // Browser only: on the server the zustand stores are module-scoped and shared across
  // requests in the same lambda, so seeding them there could leak one user's workspace
  // list into another user's server-rendered HTML.
  useState(() => {
    if (typeof window === 'undefined') return null
    if (bootUser) {
      const auth = useAuthStore.getState()
      // A partial User: the verified claims carry only id, email and metadata. The auth listener
      // replaces it with the full User once the client session loads.
      if (!auth.user) useAuthStore.setState({ user: bootUser as User, loading: false })
      else if (auth.loading) useAuthStore.setState({ loading: false })
    }
    if (bootWorkspaces.length > 0) {
      const ws = useWorkspaceStore.getState()
      if (ws.workspaces.length === 0) {
        const current = bootWorkspaces.find((w) => w.slug === workspaceSlug) ?? null
        useWorkspaceStore.setState({ workspaces: bootWorkspaces, currentWorkspace: current, loading: false })
      }
    }
    return null
  })

  return (
    <LayoutProvider>
      <HeaderProvider>
        <WorkspaceShell>{children}</WorkspaceShell>
      </HeaderProvider>
    </LayoutProvider>
  )
}

function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const params = useParams()
  const pathname = usePathname()
  const router = useRouter()
  const workspaceSlug = params?.workspaceSlug as string
  const { currentWorkspace, workspaces, loading: workspaceLoading, error: workspaceError, loadWorkspaces, setCurrentWorkspace } = useWorkspaceStore()
  const { user, loading: authLoading } = useAuthStore()
  const { layoutState, layoutRefs } = useLayoutContext()

  // Load workspaces (fallback path: only runs when the server boot could not seed them)
  useEffect(() => {
    if (user && !workspaceLoading && workspaces.length === 0) {
      loadWorkspaces()
    }
  }, [user, workspaceLoading, workspaces.length, loadWorkspaces])

  // Set current workspace based on URL slug
  useEffect(() => {
    if (workspaceSlug && workspaces.length > 0) {
      const workspace = workspaces.find(w => w.slug === workspaceSlug)
      if (workspace && workspace.id !== currentWorkspace?.id) {
        setCurrentWorkspace(workspace)
      }
      // A slug the person has no workspace for (renamed, deleted, or someone else's) would leave every
      // page waiting for a workspace that never comes: open the same page in one of theirs instead.
      if (!workspace) {
        const fallback = currentWorkspace ?? workspaces[0]
        router.replace(`/${fallback.slug}${pathname.slice(workspaceSlug.length + 1)}`)
      }
    }
  }, [workspaceSlug, workspaces, currentWorkspace, setCurrentWorkspace, router, pathname])

  // Auth loading
  if (authLoading) {
    return <PageLoader message="Initializing..." />
  }

  // No user
  if (!user) {
    return <PageLoader message="Redirecting to sign in..." />
  }

  // Read refs (ReactNode/callback values) directly: they're always current
  const refs = layoutRefs.current

  return (
    <div className="flex h-screen">
      <SidebarProvider>
        <AppSidebar activeTab={layoutState.activeTab} />
        <SidebarInset>
          <MainLayout
            secondHeader={refs.secondHeader}
            noTopPadding={layoutState.noTopPadding}
            breadcrumbLeaf={layoutState.breadcrumbLeaf}
          >
            {workspaces.length === 0 && workspaceError ? (
              <PageError message={workspaceError} onRetry={() => loadWorkspaces()} retrying={workspaceLoading} />
            ) : workspaceLoading && workspaces.length === 0 ? (
              <PageLoader message="Loading workspace..." className="min-h-[60vh] flex-1" />
            ) : (
              children
            )}
          </MainLayout>
        </SidebarInset>
        {/* Beside the routed content, so it survives navigation (the assistant drawer). */}
        <shellPanelSlot.Render />
      </SidebarProvider>
    </div>
  )
}
