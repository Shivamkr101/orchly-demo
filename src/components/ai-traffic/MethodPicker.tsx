'use client'
import { CheckCircleIcon } from '@heroicons/react/24/outline'

import React, { useCallback, useState } from 'react'
import { useParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { useSampleMode } from '@/lib/edition/sample'
import { LazyPlatformConfigDrawer } from './LazyPlatformConfigDrawer'
import { CONNECTION_METHODS, CONNECTION_METHODS_BY_ID, type ConnectionMethod } from '@/lib/ai-traffic/connection-methods'
import { aiTrafficStatusQuery } from './queries'

/** The workspace's chosen tracking method. One query key, shared by the picker, Settings and Analytics. */
export function useTrackingStatus() {
  const workspaceSlug = useParams().workspaceSlug as string
  const sampleMode = useSampleMode()
  return useQuery({ ...aiTrafficStatusQuery(workspaceSlug, sampleMode), enabled: !!workspaceSlug })
}

/**
 * After tracking is connected, changed or removed: re-read everything that depends on it (the
 * status, the setup gate's answer, and the AI Traffic numbers) instead of reloading the page.
 */
export function useInvalidateTracking() {
  const qc = useQueryClient()
  return useCallback(
    () => Promise.all(
      ['ai-traffic-status', 'ai-traffic-health', 'ai-traffic-overview', 'ai-traffic-pages', 'ai-traffic-log', 'setup-status']
        .map((key) => qc.invalidateQueries({ queryKey: [key] })),
    ).then(() => undefined),
    [qc],
  )
}

/**
 * Pick and connect the site's AI-traffic tracking method: the setup card's content (`tiles`) and the
 * Settings tab's list (`list`). Connecting a method also MAKES it the tracking source, so the page
 * never says "not configured" straight after a successful setup. `onConnected` fires once the choice
 * is saved.
 */
export function MethodPicker({ variant = 'list', onConnected }: { variant?: 'list' | 'tiles'; onConnected?: () => void }) {
  const workspaceSlug = useParams().workspaceSlug as string
  const statusQ = useTrackingStatus()
  const invalidateTracking = useInvalidateTracking()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [selected, setSelected] = useState<ConnectionMethod | null>(null)
  const [picked, setPicked] = useState<string>(CONNECTION_METHODS[0].id)
  const [choosing, setChoosing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const integration = statusQ.data?.integration ?? null
  const connectedId = integration?.platform
  const needsSetup = integration?.needsSetup ?? null
  const gaConnected = statusQ.data?.gaConnected ?? false

  const chooseMethod = useCallback(async (id: string) => {
    setChoosing(id); setError(null)
    try {
      const res = await fetch('/api/ai-traffic/integrations/status', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceSlug, method: id }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save the tracking method')
      await invalidateTracking()
      onConnected?.()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setChoosing(null)
    }
  }, [workspaceSlug, invalidateTracking, onConnected])

  const openConnect = (m: ConnectionMethod) => { setSelected(m); setDrawerOpen(true) }

  /** The action for one method: Connect (drawer), Use this (GA already connected), or its state. */
  const action = (m: ConnectionMethod, size?: 'lg') => {
    if (m.id === connectedId || (viaGa(m) && connectedId === 'google_analytics')) {
      return needsSetup ? <Badge tone="amber">Setup needed</Badge> : <Badge tone="green"><CheckCircleIcon />In use</Badge>
    }
    if (m.id === 'google_analytics' || viaGa(m)) {
      // GA has no deploy step, so choosing it IS the setup, but only once the connection exists.
      return gaConnected
        ? <Button size={size} loading={choosing === 'google_analytics'} variant={variant === 'tiles' ? 'default' : 'secondary'} className="shrink-0" disabled={choosing !== null} onClick={() => chooseMethod('google_analytics')}>Use Google Analytics</Button>
        : <Button size={size} variant={variant === 'tiles' ? 'default' : 'secondary'} className="shrink-0" asChild><a href={`/${workspaceSlug}/settings/integrations`}>Connect Google Analytics</a></Button>
    }
    return <Button size={size} variant={variant === 'tiles' ? 'default' : 'secondary'} className="shrink-0" onClick={() => openConnect(m)}>{variant === 'tiles' ? `Connect ${m.name}` : 'Connect'}</Button>
  }

  const drawer = selected && (
    <LazyPlatformConfigDrawer
      open={drawerOpen}
      onOpenChange={setDrawerOpen}
      platform={selected}
      mode="add"
      workspaceSlug={workspaceSlug}
      onSuccess={() => { void chooseMethod(selected.id) }}
    />
  )

  if (variant === 'tiles') {
    const m = CONNECTION_METHODS_BY_ID[picked] ?? CONNECTION_METHODS[0]
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <span className="text-sm font-ui text-foreground">Where is your site hosted?</span>
          <div role="radiogroup" aria-label="Hosting platform" className="grid grid-cols-3 gap-2">
            {CONNECTION_METHODS.map((x) => (
              <button
                key={x.id}
                role="radio"
                aria-checked={picked === x.id}
                onClick={() => setPicked(x.id)}
                className={cn(
                  'flex items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-left text-sm inset-ring transition-colors',
                  picked === x.id ? 'text-foreground inset-ring-foreground' : 'text-foreground-secondary inset-ring-border hover:bg-hover hover:text-foreground',
                )}
              >
                <MethodLogo src={x.icon} small />
                <span className="truncate">{shortName(x.name)}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col items-start gap-3 rounded-xl bg-subtle p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-foreground">{m.name}</span>
              <Badge size="sm" tone={m.captures === 'bots+humans' ? 'blue' : 'gray'}>{m.captures === 'bots+humans' ? 'Bots + people' : 'People only'}</Badge>
            </div>
            <p className="mt-0.5 text-xs text-foreground-secondary">{viaGa(m) ? 'Connect Google Analytics 4 to track visitors from AI answers.' : m.description}</p>
          </div>
          {action(m)}
        </div>
        {viaGa(m) && (
          <p className="tone-amber rounded-lg bg-tone px-3 py-2 text-xs text-tone-fg">
            {m.name} can&apos;t show AI crawlers, so only visitors from ChatGPT, Perplexity and Copilot are tracked.
          </p>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {drawer}
      </div>
    )
  }

  return (
    <>
      <div className="divide-y divide-border border-t border-border">
        {CONNECTION_METHODS.map((m) => (
          <div key={m.id} className="flex items-center gap-3 px-card py-3.5">
            <MethodLogo src={m.icon} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-foreground">{m.name}</span>
                <Badge size="sm" tone={m.captures === 'bots+humans' ? 'blue' : 'gray'}>
                  {m.captures === 'bots+humans' ? 'Bots + humans' : 'Humans only'}
                </Badge>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{m.description}</p>
              {viaGa(m) && (
                <p className="mt-0.5 text-xs text-foreground-secondary">Connects through Google Analytics 4</p>
              )}
            </div>
            {action(m)}
          </div>
        ))}
      </div>
      {error && <p role="alert" className="px-card pb-3 text-sm text-destructive">{error}</p>}
      {drawer}
    </>
  )
}

/**
 * Hosted builders (Framer, Webflow, Squarespace, Wix, Ghost) cannot see AI crawlers at all, and a
 * script on them would only see the people GA4 already records. So they connect Google Analytics 4
 * rather than installing anything.
 */
function viaGa(m: ConnectionMethod) {
  return m.captures === 'humans' && m.id !== 'google_analytics'
}

/** "Google Analytics 4" -> "Google Analytics" in a small tile. */
function shortName(name: string) {
  return name.replace(/\s*\(.*\)$/, '')
}

export function MethodLogo({ src, small }: { src: string; small?: boolean }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={cn('shrink-0 rounded-lg bg-subtle object-contain', small ? 'size-6 p-1' : 'size-8 p-1.5')} />
}
