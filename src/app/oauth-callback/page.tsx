'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from '@/components/ui/toast'
import { Spinner } from '@/components/ui/spinner'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { takeOAuthReturn } from '@/components/settings/integrations/shared'
import { providerOf } from '@/lib/integrations/providers'

const providerName = (id: string | undefined) => (id && providerOf(id)?.name) || 'The integration'

function OAuthCallbackContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { currentWorkspace, workspaces, setCurrentWorkspace, loadWorkspaces } = useWorkspaceStore()
  const [isProcessing, setIsProcessing] = useState(true)
  const didRunRef = useRef(false)

  useEffect(() => {
    const handleOAuthCallback = async () => {
      // Where to land after a failure: the flow's workspace once the server has vouched for the state.
      let failedSlug: string | null = null
      try {
        if (didRunRef.current) return // guard against double execution
        didRunRef.current = true

        const code = searchParams.get('code')
        const state = searchParams.get('state')
        const error = searchParams.get('error')
        const errorDescription = searchParams.get('error_description')

        // A connect that failed on our side (api/integrations/mcp) arrives with its own message.
        if (searchParams.get('status') === 'error') {
          throw new Error(searchParams.get('message') || 'Could not connect. Try again.')
        }

        if (error) {
          throw new Error(`OAuth error: ${error}${errorDescription ? ` - ${errorDescription}` : ''}`)
        }

        if (!code || !state) {
          throw new Error('Missing authorization code or state parameter')
        }

        const response = await fetch('/api/integrations/oauth/callback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, state }),
        })
        const result = (await response.json().catch(() => ({}))) as {
          provider?: string
          workspaceSlug?: string | null
          onboarding?: boolean
          error?: string
        }
        if (!response.ok) {
          failedSlug = result.workspaceSlug ?? null
          throw new Error(result.error || 'Could not finish connecting. Try again.')
        }

        toast('Connected', { description: `${providerName(result.provider)} is connected.` })

        if (workspaces.length === 0) await loadWorkspaces()
        // The flow may have started in another workspace than the one open now.
        if (result.workspaceSlug) {
          const match = useWorkspaceStore.getState().workspaces.find((w) => w.slug === result.workspaceSlug)
          if (match && match.id !== currentWorkspace?.id) setCurrentWorkspace(match)
        }
        const workspaceSlug = result.workspaceSlug || currentWorkspace?.slug || 'default'

        // Back to where the flow started (a reconnect from a chat card) when that is known, except a
        // first Google or Bing connection, whose site picker lives on the Integrations page.
        const back = takeOAuthReturn()
        const needsPicker = ['google_search_console', 'google_analytics', 'bing_webmaster_tools'].includes(String(result.provider ?? '')) && !back?.reconnect
        if (result.onboarding) {
          // Home reopens the onboarding wizard.
          router.replace('/')
        } else if (back && !back.path.includes('/settings/integrations') && !needsPicker) {
          router.replace(`${back.path}${back.path.includes('?') ? '&' : '?'}connected=${encodeURIComponent(String(result.provider ?? ''))}`)
        } else {
          router.replace(`/${workspaceSlug}/settings/integrations`)
        }

      } catch (error) {
        setIsProcessing(false)
        const message = error instanceof Error ? error.message : ''
        toast.error('Connection Failed', { description: message || 'Failed to complete the connection. Please try again.' })

        // Without a known workspace, Home picks one.
        const workspaceSlug = failedSlug ?? currentWorkspace?.slug
        router.replace(workspaceSlug ? `/${workspaceSlug}/settings/integrations?error=oauth_failed` : '/')
      }
    }

    handleOAuthCallback()
  }, [router, searchParams, currentWorkspace, workspaces, setCurrentWorkspace, loadWorkspaces])

  return isProcessing ? (
    <CallbackStatus title="Completing Connection..." description="Please wait while we finish setting up your integration." />
  ) : (
    <CallbackStatus title="Connection Failed" description="There was an issue connecting your account. Redirecting..." />
  )
}

function CallbackStatus({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-subtle">
      <div className="mx-auto flex max-w-md flex-col items-center gap-2 p-6 text-center">
        <Spinner className="mb-4" />
        <h2 className="heading-page">{title}</h2>
        <p className="text-sm text-foreground-secondary">{description}</p>
      </div>
    </div>
  )
}

export default function OAuthCallback() {
  return (
    <Suspense fallback={<CallbackStatus title="Processing OAuth..." description="Please wait while we complete the authentication." />}>
      <OAuthCallbackContent />
    </Suspense>
  )
} 