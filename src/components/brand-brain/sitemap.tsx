'use client'
import { ArrowPathIcon, TrashIcon, MagnifyingGlassIcon, PencilIcon, ChevronRightIcon } from '@heroicons/react/24/outline'

/*
 * The website's sitemap, as one card on the Website tab: where it is, how many pages it holds and
 * when it was last read, with the pages themselves behind "Show pages". Connecting or editing it
 * (the URL and the include and exclude patterns) happens in a dialog.
 */
import { useState, useEffect, useCallback } from 'react'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/field'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/empty-state'
import { Pager } from '@/components/ui/pager'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { messageOf } from '@/lib/errors'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { sampleReadOnly } from '@/components/sample-read-only'
import { supabase, getSitemapByWorkspace, createSitemapConfig, updateSitemapConfig, deleteSitemapConfig, triggerImmediateSitemapSync } from '@/lib/supabase'
import posthog from 'posthog-js'

interface SitemapConfig {
  id: string
  workspace_id: string
  sitemap_url: string
  sync_enabled: boolean | null
  sync_frequency: string | null
  status: string | null
  total_urls_found: number | null
  total_urls_stored: number | null
  last_synced_at: string | null
  next_sync_at: string | null
  include_patterns: string[] | null
  exclude_patterns: string[] | null
  error_message: string | null
}

interface SitemapUrl {
  id: string
  url: string
  title: string | null
  description: string | null
  metadata_status: string | null
  last_seen_at: string | null
}

const STATUS: Record<string, { tone: BadgeTone; label: string }> = {
  active: { tone: 'green', label: 'Active' },
  syncing: { tone: 'blue', label: 'Syncing' },
  pending: { tone: 'yellow', label: 'Pending' },
  failed: { tone: 'red', label: 'Failed' },
}

const PAGE_SIZE = 20
const SYNC_RUNNING = new Set(['pending', 'syncing'])
const POLL_MS = 3000
const MAX_POLLS = 40
const split = (v: string) => (v ? v.split(',').map((p) => p.trim()).filter(Boolean) : [])

export function SitemapCard({ workspaceId }: { workspaceId: string }) {
  const [config, setConfig] = useState<SitemapConfig | null>(null)
  const [urls, setUrls] = useState<SitemapUrl[]>([])
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [editing, setEditing] = useState(false)
  const [showPages, setShowPages] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [page, setPage] = useState(1)
  const confirm = useConfirm()
  const sampleMode = useSampleMode()

  /** Loads the config and its pages; `quiet` skips the skeleton, for refreshes while a sync runs. */
  const loadData = useCallback(async (quiet = false): Promise<string | null> => {
    if (sampleMode) {
      const [cfg, sampleUrls] = await Promise.all([sample<SitemapConfig>('brand-brain.sitemapConfig'), sample<SitemapUrl[]>('brand-brain.sitemapUrls')])
      setConfig({ ...cfg, workspace_id: workspaceId })
      setUrls(sampleUrls)
      setLoading(false)
      return null
    }
    try {
      if (!quiet) setLoading(true)
      const { data, error } = await getSitemapByWorkspace(workspaceId)
      if (error && error.code !== 'PGRST116') {
        posthog.captureException(error, { source: 'brand-brain-sitemap' })
        return null
      }
      setConfig(data || null)
      if (data) {
        const { data: urlData } = await supabase
          .from('sitemap_urls')
          .select('id, url, title, description, metadata_status, last_seen_at')
          .eq('sitemap_config_id', (data as SitemapConfig).id)
          .eq('is_active', true)
          .order('last_seen_at', { ascending: false })
          .limit(500)
        setUrls(urlData || [])
      }
      return (data as SitemapConfig | null)?.status ?? null
    } catch (error) {
      posthog.captureException(error, { source: 'brand-brain-sitemap' })
      return null
    } finally {
      setLoading(false)
    }
  }, [workspaceId, sampleMode])

  useEffect(() => { loadData() }, [loadData])

  // After a sync starts, refresh until the config leaves pending/syncing, a bounded number of times.
  const [polls, setPolls] = useState(0)
  useEffect(() => {
    if (!polls) return
    const t = setTimeout(async () => {
      const status = await loadData(true)
      setPolls((n) => (status && SYNC_RUNNING.has(status) && n < MAX_POLLS ? n + 1 : 0))
    }, POLL_MS)
    return () => clearTimeout(t)
  }, [polls, loadData])

  const handleResync = async (cfg?: SitemapConfig) => {
    const target = cfg || config
    if (!target) return
    if (sampleMode) { sampleReadOnly('Brand Brain'); return }
    setSyncing(true)
    try {
      await triggerImmediateSitemapSync(target.id, target.sitemap_url, workspaceId, {
        includePatterns: target.include_patterns || undefined,
        excludePatterns: target.exclude_patterns || undefined,
      })
      toast('Sitemap sync started')
      setPolls(1)
    } catch (error) {
      toast.error('Failed to start sync', { description: messageOf(error) })
    } finally {
      setSyncing(false)
    }
  }

  const handleSave = async (form: { url: string; include: string; exclude: string }) => {
    if (sampleMode) { sampleReadOnly('Brand Brain'); setEditing(false); return }
    const patterns = { include_patterns: split(form.include), exclude_patterns: split(form.exclude) }
    try {
      if (config) {
        const { data, error } = await updateSitemapConfig(config.id, { sitemap_url: form.url, ...patterns })
        if (error) throw error
        setConfig(data)
        toast('Sitemap updated')
        handleResync(data)
      } else {
        const { data, error } = await createSitemapConfig(workspaceId, { sitemap_url: form.url, ...patterns })
        if (error) throw error
        setConfig(data)
        toast('Sitemap connected and sync started')
      }
      setEditing(false)
    } catch (error) {
      toast.error('Failed to save', { description: messageOf(error) })
    }
  }

  const handleDelete = async () => {
    if (!config) return
    if (sampleMode) { sampleReadOnly('Brand Brain'); return }
    const ok = await confirm({
      title: 'Remove sitemap?',
      description: 'This removes the sitemap and all the pages read from it. This cannot be undone.',
      action: 'Remove',
    })
    if (!ok) return
    try {
      const { error } = await deleteSitemapConfig(config.id)
      if (error) throw error
      setConfig(null)
      setUrls([])
      toast('Sitemap removed')
    } catch (error) {
      toast.error('Failed to delete', { description: messageOf(error) })
    }
  }

  const filtered = urls.filter((u) => !searchTerm || u.url.toLowerCase().includes(searchTerm.toLowerCase()) || u.title?.toLowerCase().includes(searchTerm.toLowerCase()))
  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const status = config?.status ? STATUS[config.status] : null

  return (
    <Card className="overflow-hidden">
      <CardHeader
        actions={loading ? null : config ? (
          <>
            <Button variant="secondary" size="sm" onClick={() => handleResync()} loading={syncing}>{!syncing && <ArrowPathIcon />}Resync</Button>
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}><PencilIcon />Edit</Button>
            <Button variant="destructive-ghost" size="icon-sm" aria-label="Remove sitemap" onClick={() => void handleDelete()}><TrashIcon /></Button>
          </>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>Connect sitemap</Button>
        )}
      >
        <CardTitle badge={status && <Badge tone={status.tone}>{status.label}</Badge>} info="Every page in your sitemap is known to agents, so they can look any of them up.">Sitemap</CardTitle>
        <CardDescription className="break-all">
          {loading ? <Skeleton className="h-4 w-64" /> : config
            ? <>{config.sitemap_url}<span className="text-muted-foreground"> · {config.total_urls_stored || 0} pages{config.last_synced_at ? ` · synced ${new Date(config.last_synced_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}</span></>
            : 'Not connected. Agents only know the key pages above.'}
        </CardDescription>
      </CardHeader>

      {loading && <CardContent><Skeleton className="h-9 w-full" /></CardContent>}

      {config?.error_message && (
        <CardContent>
          <Alert tone="danger"><AlertDescription>{config.error_message}</AlertDescription></Alert>
        </CardContent>
      )}

      {config && urls.length === 0 && !loading && (
        <div className="border-t border-border">
          <EmptyState
            variant="section"
            title="No pages read yet"
          />
        </div>
      )}

      {config && urls.length > 0 && (
        <>
          <div className="border-t border-border px-5 py-2.5">
            <Button variant="ghost" size="sm" onClick={() => setShowPages((s) => !s)} aria-expanded={showPages}>
              <ChevronRightIcon className={cn('transition-transform', showPages && 'rotate-90')} />
              {showPages ? 'Hide pages' : `Show ${urls.length} pages`}
            </Button>
          </div>
          {showPages && (
            <>
              <div className="border-t border-border px-5 py-3">
                <Input icon={MagnifyingGlassIcon} placeholder="Search pages" aria-label="Search pages" value={searchTerm} onChange={(e) => { setSearchTerm(e.target.value); setPage(1) }} />
              </div>
              {filtered.length === 0 ? (
                /* A header row and an empty pager around nothing only ask the reader to parse a
                   grid to learn it is empty, so both go and the state says it plainly. */
                <EmptyState
                  variant="section"
                  title="No pages match"
                  action={<Button variant="secondary" size="sm" onClick={() => { setSearchTerm(''); setPage(1) }}>Clear search</Button>}
                />
              ) : (
                <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Page</TableHead>
                      <TableHead>Title</TableHead>
                      <TableHead className="w-28">Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((u) => (
                      <TableRow key={u.id}>
                        <TableCell className="max-w-xs">
                          <a href={u.url} target="_blank" rel="noopener noreferrer" className="block truncate text-foreground hover:underline" title={u.url}>
                            {u.url.replace(/^https?:\/\/(www\.)?/, '')}
                          </a>
                        </TableCell>
                        <TableCell className="max-w-xs"><span className="block truncate text-foreground-secondary">{u.title || 'No title'}</span></TableCell>
                        <TableCell>
                          {u.metadata_status === 'extracted' ? <Badge tone="green">Read</Badge> : u.metadata_status === 'failed' ? <Badge tone="red">Failed</Badge> : <Badge>Pending</Badge>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <Pager page={page} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} noun="pages" className="px-5 py-3" />
                </>
              )}
            </>
          )}
        </>
      )}

      <SitemapDialog open={editing} config={config} onClose={() => setEditing(false)} onSave={handleSave} />
    </Card>
  )
}

function SitemapDialog({ open, config, onClose, onSave }: { open: boolean; config: SitemapConfig | null; onClose: () => void; onSave: (f: { url: string; include: string; exclude: string }) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [include, setInclude] = useState('')
  const [exclude, setExclude] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!open) return
    setUrl(config?.sitemap_url ?? '')
    setInclude((config?.include_patterns ?? []).join(', '))
    setExclude((config?.exclude_patterns ?? []).join(', '))
  }, [open, config])
  const save = async () => {
    if (!url.trim()) return
    setSaving(true)
    await onSave({ url: url.trim(), include, exclude })
    setSaving(false)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{config ? 'Edit sitemap' : 'Connect sitemap'}</DialogTitle>
          <DialogDescription>Sitemap index files with several sitemaps work too.</DialogDescription>
        </DialogHeader>
        <form className="contents" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <DialogBody className="flex flex-col gap-4">
            <Field label="Sitemap URL">
              <Input autoFocus placeholder="https://example.com/sitemap.xml" value={url} onChange={(e) => setUrl(e.target.value)} />
            </Field>
            <Field label="Only include" optional hint="Comma-separated parts of a URL, e.g. /blog/, /products/">
              <Input value={include} onChange={(e) => setInclude(e.target.value)} />
            </Field>
            <Field label="Leave out" optional hint="Comma-separated, e.g. /tag/, /author/, /page/">
              <Input value={exclude} onChange={(e) => setExclude(e.target.value)} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!url.trim()} loading={saving}>{config ? 'Save and resync' : 'Connect and sync'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
