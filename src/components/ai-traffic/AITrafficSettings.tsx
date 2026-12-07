'use client'
import { CheckCircleIcon, UserIcon, BoltIcon } from '@heroicons/react/24/outline'
import { RobotIcon } from '@/components/icons'

import React, { useCallback, useState } from 'react'
import { useParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { PageBody } from '@/components/ui/page'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { EmptyState } from '@/components/ui/empty-state'
import { Spinner } from '@/components/ui/spinner'
import { useSampleMode } from '@/lib/edition/sample'
import { LazyPlatformConfigDrawer } from './LazyPlatformConfigDrawer'
import { MethodPicker, MethodLogo, useTrackingStatus, useInvalidateTracking } from './MethodPicker'
import { CONNECTION_METHODS_BY_ID, type ConnectionMethod } from '@/lib/ai-traffic/connection-methods'
import { aiTrafficHealthQuery, type TrackingIntegration } from './queries'

function relTime(iso: string | null): string {
  if (!iso) return 'never'
  const then = new Date(iso.replace(' ', 'T')).getTime()
  if (Number.isNaN(then)) return 'never'
  const s = Math.max(0, Math.floor((Date.now() - then) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
const fmt = (n: number) => n.toLocaleString()

export function AITrafficSettings() {
  const workspaceSlug = useParams().workspaceSlug as string
  const sampleMode = useSampleMode()

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [selected, setSelected] = useState<ConnectionMethod | null>(null)

  const statusQ = useTrackingStatus()
  const healthQ = useQuery({ ...aiTrafficHealthQuery(workspaceSlug, sampleMode), enabled: !!workspaceSlug })
  const invalidateTracking = useInvalidateTracking()
  const refetch = useCallback(() => { void invalidateTracking() }, [invalidateTracking])

  const integration: TrackingIntegration | null = statusQ.data?.integration ?? null
  const health = healthQ.data
  // The chosen tracking method. Google Analytics is an entry in the catalog like any other.
  const connectedId = integration?.platform
  const connectedMeta = connectedId ? CONNECTION_METHODS_BY_ID[connectedId] : undefined
  const needsSetup = integration?.needsSetup ?? null

  const openManage = () => {
    const method = connectedId ? CONNECTION_METHODS_BY_ID[connectedId] : undefined
    if (!method) return
    setSelected(method); setDrawerOpen(true)
  }

  const loading = statusQ.isLoading

  return (
    <PageBody className="mx-auto w-full max-w-4xl">
      <Card>
        <CardHeader>
          <CardTitle>Tracking status</CardTitle>
          <CardDescription>How AI-bot and AI-referral traffic is being captured for this workspace.</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><Spinner />Loading…</div>
          ) : !integration ? (
            <EmptyState
              variant="section"
              art="plug"
              title="No tracking configured yet"
            />
          ) : (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3">
                  {connectedMeta?.icon && <MethodLogo src={connectedMeta.icon} />}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{connectedMeta?.name || connectedId}</span>
                      <MethodStatus needsSetup={!!needsSetup} pending={!!integration.pending} label="Active" />
                    </div>
                    {integration.domain && <p className="mt-0.5 truncate text-xs text-muted-foreground">{integration.domain}</p>}
                  </div>
                </div>
                <Button variant="secondary" onClick={openManage}>Manage</Button>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-border inset-ring inset-ring-border sm:grid-cols-4">
                <Stat label="Last event" value={healthQ.isLoading ? '…' : relTime(health?.lastEventAt ?? null)}
                  sub={health?.lastEventPlatform ? `${health.lastEventType === 'bot' ? 'bot' : 'human'} · ${health.lastEventPlatform}` : undefined} />
                <Stat label="Events (7d)" value={healthQ.isLoading ? '…' : fmt(health?.events7d ?? 0)} />
                <Stat label="Events (30d)" value={healthQ.isLoading ? '…' : fmt(health?.events30d ?? 0)} />
                <Stat label="Bot / Human (7d)" value={healthQ.isLoading ? '…' : `${fmt(health?.bot7d ?? 0)} / ${fmt(health?.human7d ?? 0)}`} />
              </div>
              {needsSetup === 'not_connected' && (
                <Alert tone="warning" className="mt-3">
                  <AlertDescription>
                    {connectedMeta?.name || connectedId} is selected as your tracking source but is not connected yet. Connect it in Settings → Integrations.
                  </AlertDescription>
                </Alert>
              )}
              {needsSetup === 'no_property' && (
                <Alert tone="warning" className="mt-3">
                  <AlertDescription>
                    Google Analytics is selected but no GA4 property is chosen. Pick one in Settings → Integrations to start syncing.
                  </AlertDescription>
                </Alert>
              )}
              {!needsSetup && !healthQ.isLoading && (health?.events7d ?? 0) === 0 && (
                <Alert tone="warning" className="mt-3">
                  <AlertDescription>No events in the last 7 days. Verify the integration is deployed and your site is receiving traffic.</AlertDescription>
                </Alert>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Connection methods</CardTitle>
          <CardDescription>Pick the one that matches where your site is hosted. One active method per workspace.</CardDescription>
        </CardHeader>
        {/* The picker re-reads the status and the numbers itself once a method is saved. */}
        <MethodPicker />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>How AI traffic tracking works</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <HowItem icon={RobotIcon} title="Edge and server methods capture bots">
            Cloudflare, Vercel and WordPress run at the request layer, so they see AI crawlers like GPTBot and ClaudeBot fetching your pages. This shows whether AI engines are actually reading your content.
          </HowItem>
          <HowItem icon={UserIcon} title="Hosted platforms capture humans via GA4">
            Fully-hosted builders like Squarespace, Wix, Framer and Webflow can&apos;t see bots, but Google Analytics referral data shows when a person clicked through from ChatGPT, Perplexity or Copilot, with country and device.
          </HowItem>
          <Alert tone="info">
            <BoltIcon />
            <AlertTitle>Want bot tracking on a hosted site?</AlertTitle>
            <AlertDescription>
              Point your domain through Cloudflare (free plan, proxy on) and use the Cloudflare method instead. The Worker sees AI crawlers no matter what&apos;s behind it, so Squarespace, Wix, Framer and Webflow sites can capture bots too.
            </AlertDescription>
          </Alert>
          <p className="border-t border-border pt-3 text-xs text-muted-foreground">
            All events flow into one store and power the Analytics and Traffic log tabs. Historical data is preserved if you switch or remove a method.
          </p>
        </CardContent>
      </Card>

      {selected && (
        <LazyPlatformConfigDrawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          platform={selected}
          mode="edit"
          workspaceSlug={workspaceSlug}
          onSuccess={refetch}
          integration={integration ? { platform: integration.platform, configured: true, pending: !!integration.pending, domain: integration.domain || undefined } : undefined}
        />
      )}
    </PageBody>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-background px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-sm font-semibold text-foreground">{value}</p>
      {sub && <p className="mt-0.5 truncate text-xs text-muted-foreground">{sub}</p>}
    </div>
  )
}

function MethodStatus({ needsSetup, pending, label }: { needsSetup: boolean; pending: boolean; label: string }) {
  if (needsSetup) return <Badge tone="amber">Setup needed</Badge>
  if (pending) return <Badge tone="amber">Waiting for first visit</Badge>
  return <Badge tone="green"><CheckCircleIcon />{label}</Badge>
}

function HowItem({ icon: Icon, title, children }: { icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted inset-ring inset-ring-border">
        <Icon className="size-4 text-foreground-secondary" />
      </div>
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="mt-1 text-xs text-muted-foreground">{children}</p>
      </div>
    </div>
  )
}
