'use client'
import { ExclamationTriangleIcon, ArrowUpRightIcon, CheckIcon, DocumentDuplicateIcon, ArrowDownTrayIcon, GlobeAltIcon, KeyIcon, ArrowPathIcon, LockClosedIcon, MinusIcon, PuzzlePieceIcon, LinkSlashIcon } from '@heroicons/react/24/outline'

/**
 * Connect WordPress through the Orchly plugin. One component, mounted in Settings > Integrations
 * and in the AI traffic drawer, so the two places can never describe the connection differently.
 *
 * The key is returned once by the server and lives only in this component's memory. Once it is
 * gone (reload, unmount) the only way to see a key again is to rotate it.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { toast } from '@/components/ui/toast'
import { timeAgo, exactTime } from '@/lib/dates/relative'
import { cn } from '@/lib/utils'
import { SectionHeader } from '@/components/ui/section';

export type WordPressConnectionStatus = 'pending' | 'connected' | 'outdated'

export interface WordPressConnectionSummary {
  id: string
  status: WordPressConnectionStatus
  siteUrl: string | null
  pluginVersion: string | null
  updateAvailable: boolean
  seoPlugin: {
    id: 'yoast' | 'rankmath' | 'aioseo' | 'seopress' | 'tsf' | 'core' | 'unsupported'
    name: string
    version: string
  } | null
  cachePlugin: string | null
  capabilities: string[]
  reachable: boolean | null
  reachError: string | null
  lastSeenAt: string | null
  connectedAt: string | null
}

interface PluginInfo {
  latestVersion: string
  downloadUrl: string
}

interface WordPressConnectCardProps {
  workspaceSlug: string
  /** Fires once the first load settles and on every status change after it. */
  onStatusChange?: (status: WordPressConnectionStatus | 'none', connection: WordPressConnectionSummary | null) => void
  /** Tighter spacing for drawers. */
  compact?: boolean
}

const API = '/api/plugins/wordpress'
const DEFAULT_DOWNLOAD_URL = '/api/plugins/wordpress/download'
const POLL_INTERVAL_MS = 5_000
const POLL_LIMIT_MS = 10 * 60_000

type Action = 'generate' | 'rotate' | 'disconnect' | 'refresh'

function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    const u = new URL(url.startsWith('http') ? url : `https://${url}`)
    const path = u.pathname.replace(/\/+$/, '')
    return `${u.host}${path}`
  } catch {
    return url
  }
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({}))
  return (body && typeof body.error === 'string' && body.error) || fallback
}
function Callout({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <Alert tone="warning">
      <ExclamationTriangleIcon />
      <AlertTitle>{title}</AlertTitle>
      {(children || action) && (
        <AlertDescription className="flex flex-col items-start gap-2">
          {children && <div>{children}</div>}
          {action}
        </AlertDescription>
      )}
    </Alert>
  )
}

function DownloadButton({ href, label = 'Download plugin', variant = 'secondary' }: {
  href: string; label?: string; variant?: 'secondary' | 'default'
}) {
  return (
    <Button variant={variant} asChild size="sm">
      <a href={href} download>
        <ArrowDownTrayIcon />
        {label}
      </a>
    </Button>
  )
}

/** The whole setup in order, on every screen before the plugin connects, so nobody has to guess. */
function InstallSteps({ downloadUrl, keyReady }: { downloadUrl: string; keyReady: boolean }) {
  const steps: React.ReactNode[] = [
    <>Download the plugin, then in WordPress go to Plugins, Add New, Upload Plugin, and activate it</>,
    keyReady ? <>Copy the key above</> : <>Generate a key here and copy it</>,
    <>In WordPress, open Orchly in the menu, paste the key and click Connect</>,
  ]
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        icon={PuzzlePieceIcon}
        title="Install the plugin"
        description="Three steps in your WordPress admin."
        actions={<DownloadButton href={downloadUrl} />}
      />
      <ol className="flex flex-col gap-2">
        {steps.map((step, i) => (
          <li key={i} className="flex items-start gap-2.5 text-xs text-foreground">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-2xs font-medium tabular-nums text-muted-foreground inset-ring inset-ring-border">
              {i + 1}
            </span>
            <span className="pt-0.5">{step}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

function CardSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading WordPress connection">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Skeleton className="size-4" />
          <Skeleton className="h-4 w-36" />
        </div>
        <Skeleton className="h-3 w-56" />
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Skeleton className="h-5 w-14" />
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-5 w-16" />
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-3 w-44" />
        <Skeleton className="h-3 w-36" />
        <Skeleton className="h-3 w-28" />
      </div>
      <Skeleton className="h-8 w-28" />
    </div>
  )
}

export function WordPressConnectCard({ workspaceSlug, onStatusChange, compact = false }: WordPressConnectCardProps) {

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [connection, setConnection] = useState<WordPressConnectionSummary | null>(null)
  const [plugin, setPlugin] = useState<PluginInfo | null>(null)
  const [apiKey, setApiKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState<Action | null>(null)
  const [readOnly, setReadOnly] = useState<string | null>(null)
  const confirm = useConfirm()
  const [pollExpired, setPollExpired] = useState(false)

  const mountedRef = useRef(true)
  const prevStatusRef = useRef<WordPressConnectionStatus | 'none' | null>(null)
  const pollStartedAtRef = useRef<number>(0)
  const onStatusChangeRef = useRef(onStatusChange)
  onStatusChangeRef.current = onStatusChange

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const downloadUrl = plugin?.downloadUrl || DEFAULT_DOWNLOAD_URL

  /** Single place a new summary lands, so the "it just connected" moment is detected once. */
  const applySummary = useCallback((next: WordPressConnectionSummary | null) => {
    const prev = prevStatusRef.current
    const nextStatus = next?.status ?? 'none'
    if (prev === 'pending' && (nextStatus === 'connected' || nextStatus === 'outdated')) {
      setApiKey(null)
      toast('WordPress connected', { description: hostOf(next?.siteUrl ?? null) ?? 'The plugin is talking to Orchly.' })
    }
    prevStatusRef.current = nextStatus
    setConnection(next)
    if (prev !== nextStatus) onStatusChangeRef.current?.(nextStatus, next)
  }, [toast])

  const load = useCallback(async (opts: { silent?: boolean } = {}) => {
    if (!workspaceSlug) return
    if (!opts.silent) setLoadError(null)
    try {
      const res = await fetch(`${API}?workspaceSlug=${encodeURIComponent(workspaceSlug)}`, { cache: 'no-store' })
      if (!mountedRef.current) return
      if (!res.ok) {
        // A failed background poll should not blank a card the user is reading.
        if (!opts.silent) setLoadError(await readError(res, 'Could not load the WordPress connection.'))
        return
      }
      const data = await res.json()
      if (!mountedRef.current) return
      setPlugin(data.plugin ?? null)
      applySummary(data.connection ?? null)
    } catch {
      if (!opts.silent && mountedRef.current) setLoadError('Could not load the WordPress connection.')
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [workspaceSlug, applySummary])

  useEffect(() => {
    setLoading(true)
    setApiKey(null)
    prevStatusRef.current = null
    void load()
  }, [load])

  // Poll while a fresh key is on screen and the plugin has not used it yet.
  const polling = !!apiKey && connection?.status === 'pending' && !pollExpired
  useEffect(() => {
    if (!polling) return
    if (!pollStartedAtRef.current) pollStartedAtRef.current = Date.now()
    const id = window.setInterval(() => {
      if (Date.now() - pollStartedAtRef.current > POLL_LIMIT_MS) {
        setPollExpired(true)
        return
      }
      void load({ silent: true })
    }, POLL_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [polling, load])

  const handleForbidden = async (res: Response) => {
    setReadOnly(await readError(res, 'You need editor access to change this connection.'))
  }

  const issueKey = async (action: 'generate' | 'rotate') => {
    setBusy(action)
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceSlug, action }),
      })
      if (res.status === 403) return handleForbidden(res)
      if (res.status === 409) {
        toast('A key already exists', { description: 'Rotate it to get a new one.' })
        await load()
        return
      }
      if (!res.ok) {
        toast.error('Error', { description: await readError(res, 'Could not create a key.') })
        return
      }
      const data = await res.json()
      if (!mountedRef.current) return
      pollStartedAtRef.current = Date.now()
      setPollExpired(false)
      setCopied(false)
      setApiKey(data.apiKey)
      applySummary(data.connection ?? null)
      if (action === 'rotate') toast('Key rotated', { description: 'The old key no longer works.' })
    } catch {
      toast.error('Error', { description: 'Could not create a key.' })
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const disconnect = async () => {
    setBusy('disconnect')
    try {
      const res = await fetch(`${API}?workspaceSlug=${encodeURIComponent(workspaceSlug)}`, { method: 'DELETE' })
      if (res.status === 403) return handleForbidden(res)
      if (!res.ok) {
        toast.error('Error', { description: await readError(res, 'Could not disconnect.') })
        return
      }
      if (!mountedRef.current) return
      setApiKey(null)
      applySummary(null)
      toast('WordPress disconnected', { description: 'Changes already made on the site stay.' })
    } catch {
      toast.error('Error', { description: 'Could not disconnect.' })
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const checkStatus = async () => {
    setBusy('refresh')
    pollStartedAtRef.current = Date.now()
    setPollExpired(false)
    await load()
    if (mountedRef.current) setBusy(null)
  }

  const copyKey = () => {
    if (!apiKey) return
    navigator.clipboard?.writeText(apiKey).then(
      () => {
        setCopied(true)
        window.setTimeout(() => { if (mountedRef.current) setCopied(false) }, 2000)
      },
      () => toast.error('Copy failed', { description: 'Select the key and copy it by hand.' }),
    )
  }

  const disabled = busy !== null || !!readOnly
  const gap = cn('flex flex-col', compact ? 'gap-4' : 'gap-6')

  const readOnlyNote = readOnly && (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <LockClosedIcon className="size-3.5 shrink-0" />
      {readOnly}
    </p>
  )

  const confirmRotate = async () => {
    const ok = await confirm({
      title: 'Rotate the key?',
      description: 'The old key stops working right away. Paste the new one into the plugin to reconnect.',
      action: 'Rotate key',
      destructive: false,
    })
    if (ok) void issueKey('rotate')
  }

  const confirmDisconnect = async () => {
    const ok = await confirm({
      title: 'Disconnect WordPress?',
      description: 'Publishing, fixes and tracking stop. Changes already made on the site stay.',
      action: 'Disconnect',
    })
    if (ok) void disconnect()
  }

  // (a) Loading
  if (loading) return <CardSkeleton />

  // Load failed, including "not a member of this workspace".
  if (loadError) {
    // A failure is not an empty state: it goes through the same callout every other WordPress
    // problem uses, and it says what to do about it.
    return (
      <Callout
        title="Could not load WordPress"
        action={
          <Button variant="secondary" onClick={() => { setLoading(true); void load() }}>
            <ArrowPathIcon />
            Retry
          </Button>
        }
      >
        {loadError}
      </Callout>
    )
  }

  // (c) A key was just generated or rotated and is still in memory.
  if (apiKey && connection?.status === 'pending') {
    return (
      <div className={gap}>
        <section className="flex flex-col gap-3">
          <SectionHeader icon={KeyIcon} title="Your connection key" description="Shown once. Copy it now." />
          <div className="flex gap-2">
            <Input
              readOnly
              value={apiKey}
              aria-label="WordPress connection key"
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 font-mono"
            />
            <Button variant="secondary" className="shrink-0" onClick={copyKey}>
              {copied ? <CheckIcon /> : <DocumentDuplicateIcon />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </section>

        <InstallSteps downloadUrl={downloadUrl} keyReady />

        <Alert>
          <AlertDescription className="flex items-center justify-between gap-3">
            {pollExpired ? (
              <span>Stopped checking. Connected already?</span>
            ) : (
              <span className="flex items-center gap-2">
                <span className="tone-amber relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-tone-solid opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-tone-solid" />
                </span>
                Waiting for WordPress to connect
              </span>
            )}
            {pollExpired && (
              <Button variant="secondary" size="sm" className="shrink-0" onClick={checkStatus} disabled={busy !== null} loading={busy === 'refresh'}>
                {busy !== 'refresh' && <ArrowPathIcon />}
                Check status
              </Button>
            )}
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  // (b) Nothing connected.
  if (!connection) {
    return (
      <div className={gap}>
        <section className="flex flex-col gap-3">
          <SectionHeader
            icon={KeyIcon}
            title="Connect your site"
            description="Generate a key, then paste it into the Orchly plugin in your WordPress admin."
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => issueKey('generate')} disabled={disabled} loading={busy === 'generate'}>
              {busy !== 'generate' && <KeyIcon />}
              Generate key
            </Button>
          </div>
          {readOnlyNote}
        </section>
        <InstallSteps downloadUrl={downloadUrl} keyReady={false} />
      </div>
    )
  }

  // (d) Pending, but the key is no longer in memory.
  if (connection.status === 'pending') {
    return (
      <div className={gap}>
        <section className="flex flex-col gap-3">
          <SectionHeader
            icon={PuzzlePieceIcon}
            title="Waiting for the plugin to connect"
            description="Lost the key? Rotate it to get a new one."
            actions={<Badge tone="amber">Waiting</Badge>}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={checkStatus} disabled={busy !== null} loading={busy === 'refresh'}>
              {busy !== 'refresh' && <ArrowPathIcon />}
              Check status
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void confirmRotate()} disabled={disabled} loading={busy === 'rotate'}>
              {busy !== 'rotate' && <KeyIcon />}
              Rotate key
            </Button>
          </div>
          {readOnlyNote}
        </section>
        <InstallSteps downloadUrl={downloadUrl} keyReady={false} />
        <DisconnectSection compact={compact} disabled={disabled} busy={busy === 'disconnect'} onClick={() => void confirmDisconnect()} />
      </div>
    )
  }

  // (e) Connected, (f) outdated.
  const outdated = connection.status === 'outdated'
  const host = hostOf(connection.siteUrl)
  const seo = connection.seoPlugin
  const seoName = !seo ? null : seo.id === 'core' ? 'No SEO plugin' : seo.name
  const caps = new Set(connection.capabilities ?? [])
  const hasSeo = [...caps].some((c) => c.startsWith('seo.'))
  const seoLabel = seo?.id === 'unsupported'
    ? `SEO tags (${seo.name} is not supported)`
    : `SEO tags through ${!seo || seo.id === 'core' ? 'WordPress' : seo.name}`
  const capabilityRows: { label: string; on: boolean }[] = [
    { label: 'Create and update content', on: caps.has('content.create') || caps.has('content.update') },
    { label: 'Publish live', on: caps.has('content.publish') },
    { label: seoLabel, on: hasSeo },
    { label: 'robots.txt', on: caps.has('robots_txt') },
    { label: 'Redirects', on: caps.has('redirects') },
    { label: 'Undo changes', on: caps.has('revert') },
  ]

  return (
    <div className={gap}>
      <section className="flex flex-col gap-3">
        <SectionHeader
          icon={GlobeAltIcon}
          title={
            connection.siteUrl ? (
              <a
                href={connection.siteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-w-full items-center gap-1 hover:underline"
              >
                <span className="truncate">{host}</span>
                <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
              </a>
            ) : 'WordPress site'
          }
          description="Publishing, SEO fixes and AI traffic run through this site."
          actions={outdated ? <Badge tone="amber">Update required</Badge> : <Badge tone="green">Connected</Badge>}
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {connection.pluginVersion && <Badge>Plugin {connection.pluginVersion}</Badge>}
          {connection.updateAvailable && !outdated && (
            <a href={downloadUrl} download title={plugin?.latestVersion ? `Download ${plugin.latestVersion}` : 'Download the latest plugin'}>
              <Badge tone="amber">
                <ArrowDownTrayIcon />
                Update available
              </Badge>
            </a>
          )}
          {seoName && <Badge>{seoName}</Badge>}
          {connection.lastSeenAt && (
            <Badge title={exactTime(connection.lastSeenAt)}>Seen {timeAgo(connection.lastSeenAt)}</Badge>
          )}
        </div>
      </section>

      {outdated && (
        <Callout
          title={`Plugin version ${connection.pluginVersion ?? 'installed'} is too old`}
          action={<DownloadButton href={downloadUrl} label="Download latest plugin" />}
        >
          Download the latest plugin and upload it in WordPress. It replaces the old one.
        </Callout>
      )}

      {connection.reachable === false && (
        <Callout title="Orchly cannot reach your site">
          {connection.reachError && <p className="font-mono text-xs wrap-break-word">{connection.reachError}</p>}
          <p>A security plugin or firewall blocking /wp-json/ is the usual cause.</p>
        </Callout>
      )}

      {connection.cachePlugin && (
        <Callout title={`${connection.cachePlugin} is caching pages`}>
          Crawler visits to cached pages are not counted.
        </Callout>
      )}

      <section className="flex flex-col gap-3">
        <SectionHeader icon={PuzzlePieceIcon} title="What Orchly can do" description="Read from the plugin on its last check-in." />
        <ul className={cn('grid gap-x-4 gap-y-1.5', compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}>
          {capabilityRows.map((row) => (
            <li
              key={row.label}
              className={cn('flex items-center gap-2 text-xs', row.on ? 'text-foreground' : 'text-muted-foreground')}
            >
              {row.on
                ? <CheckIcon className="size-3.5 shrink-0 text-muted-foreground" />
                : <MinusIcon className="size-3.5 shrink-0 text-muted-foreground" />}
              <span className="truncate">{row.label}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <SectionHeader icon={KeyIcon} title="Connection key" description="Rotate if the key was shared or leaked." />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => void confirmRotate()} disabled={disabled} loading={busy === 'rotate'}>
            {busy !== 'rotate' && <KeyIcon />}
            Rotate key
          </Button>
          <Button variant="secondary" size="sm" onClick={checkStatus} disabled={busy !== null} loading={busy === 'refresh'}>
            {busy !== 'refresh' && <ArrowPathIcon />}
            Refresh
          </Button>
        </div>
        {readOnlyNote}
      </section>

      <DisconnectSection compact={compact} disabled={disabled} busy={busy === 'disconnect'} onClick={() => void confirmDisconnect()} />
    </div>
  )
}

function DisconnectSection({ compact, disabled, busy, onClick }: {
  compact: boolean; disabled: boolean; busy: boolean; onClick: () => void
}) {
  return (
    <section className={cn('flex items-center justify-between gap-3 border-t border-border', compact ? 'pt-4' : 'pt-5')}>
      <div className="min-w-0">
        <h3 className="heading-group">Disconnect</h3>
        <p className="mt-1 text-xs text-muted-foreground">Publishing, fixes and tracking stop. Changes already made stay.</p>
      </div>
      <Button variant="destructive" size="sm" className="shrink-0" onClick={onClick} disabled={disabled} loading={busy}>
        {!busy && <LinkSlashIcon />}
        Disconnect
      </Button>
    </section>
  )
}
