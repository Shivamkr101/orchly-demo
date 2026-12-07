'use client'
import { ArrowRightIcon, CheckCircleIcon, ExclamationCircleIcon } from '@heroicons/react/24/outline'

import React, { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropZone } from '@/components/ui/drop-zone'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { useSampleMode } from '@/lib/edition/sample'
import { useShoppingCatalog } from '@/hooks/useShoppingData'
import type { CatalogImportStatus } from '@/lib/shopping/catalog/read'

/**
 * Import a catalog: a Shopify store address, or a CSV / Merchant Center file. Then the import
 * running (read, then match to AI answers) and what it found. Used by the Shopping setup card and
 * by the "Update catalog" dialog, so there is one import flow.
 */
export function CatalogImport({ workspaceId, onDone, doneLabel = 'View products' }: {
  workspaceId: string
  onDone: () => void
  doneLabel?: string
}) {
  const qc = useQueryClient()
  const sampleMode = useSampleMode()
  const { data: catalog } = useShoppingCatalog(workspaceId)
  const [domain, setDomain] = useState('')
  const [busy, setBusy] = useState<'shopify' | 'file' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [startedId, setStartedId] = useState<string | null>(null)

  // Only an import started here takes over; an old failure is not this visit's news.
  const running = startedId && catalog?.lastImport?.id === startedId ? catalog.lastImport : null

  async function start(req: () => Promise<Response>, kind: 'shopify' | 'file') {
    if (sampleMode) { setError('Imports are off while sample data is shown.'); return }
    setBusy(kind); setError(null)
    try {
      const res = await req()
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'The import did not start.')
      setStartedId(body.importId)
      await qc.invalidateQueries({ queryKey: ['shopping-catalog'] })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const fetchShopify = (e: React.FormEvent) => {
    e.preventDefault()
    if (!domain.trim()) return
    start(() => fetch('/api/shopping/catalog/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace_id: workspaceId, source: 'shopify', domain: domain.trim() }),
    }), 'shopify')
  }
  const upload = (files: File[]) => {
    const file = files[0]
    if (!file) return
    const form = new FormData()
    form.set('workspace_id', workspaceId)
    form.set('file', file)
    start(() => fetch('/api/shopping/catalog/import', { method: 'POST', body: form }), 'file')
  }

  if (running) return <ImportProgress imp={running} onDone={onDone} doneLabel={doneLabel} onRetry={() => setStartedId(null)} />

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={fetchShopify} className="flex flex-col gap-2">
        <label htmlFor="shopify-domain" className="flex items-center gap-2 text-sm font-ui text-foreground">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/provider-logos/shopify.svg" alt="" className="size-4" />
          Shopify store
        </label>
        <div className="flex gap-2">
          <Input
            id="shopify-domain"
            size="lg"
            className="flex-1"
            placeholder="yourstore.com"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            disabled={!!busy}
            autoComplete="off"
          />
          <Button type="submit" size="lg" disabled={!domain.trim() || !!busy} loading={busy === 'shopify'}>Fetch</Button>
        </div>
        <p className="text-xs text-muted-foreground">Reads your public storefront catalog. No app to install.</p>
      </form>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-ui text-foreground">Upload a file</span>
        <DropZone
          compact
          accept=".csv,.tsv,.txt,.json,text/csv,text/tab-separated-values,application/json"
          onFiles={upload}
          busy={busy === 'file'}
          disabled={!!busy}
          title="Drop a CSV or Merchant Center feed"
          description={<>A title and a brand per product. <a href="/shopping-catalog-example.csv" download onClick={(e) => e.stopPropagation()} className="text-interactive underline decoration-border-emphasis underline-offset-2">Download an example</a></>}
        />
      </div>

      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <ExclamationCircleIcon className="mt-0.5 size-4 shrink-0" /> {error}
        </p>
      )}
    </div>
  )
}

/** The running import: read, match, done, with the counts as they land. */
function ImportProgress({ imp, onDone, doneLabel, onRetry }: { imp: CatalogImportStatus; onDone: () => void; doneLabel: string; onRetry: () => void }) {
  const stats = (imp.stats ?? {}) as { products?: number; categories?: number; matched?: number; warnings?: string[] }
  if (imp.status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-4">
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <ExclamationCircleIcon className="mt-0.5 size-4 shrink-0" /> {imp.error || 'The import failed.'}
        </p>
        <Button variant="secondary" onClick={onRetry}>Try again</Button>
      </div>
    )
  }
  const steps = [
    { label: `Reading ${imp.input ?? 'your catalog'}`, done: imp.status !== 'running', detail: stats.products != null ? `${stats.products.toLocaleString()} products, ${stats.categories ?? 0} categories` : null },
    { label: 'Matching to AI answers', done: imp.status === 'done', detail: imp.status === 'done' ? `${(stats.matched ?? 0).toLocaleString()} already named by AI` : null },
  ]
  const current = steps.findIndex((s) => !s.done)
  return (
    <div className="flex flex-col gap-6">
      <ol className="flex flex-col gap-4">
        {steps.map((s, i) => (
          <li key={s.label} className="flex items-start gap-3">
            <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
              {s.done ? <CheckCircleIcon className="size-5 text-success" /> : i === current ? <Spinner /> : <span className="size-2 rounded-full bg-border-emphasis" />}
            </span>
            <div className="flex flex-col">
              <span className={cn('text-sm', s.done || i === current ? 'text-foreground' : 'text-muted-foreground')}>{s.label}</span>
              {s.detail && <span className="text-xs text-foreground-secondary">{s.detail}</span>}
            </div>
          </li>
        ))}
      </ol>
      {stats.warnings?.length ? <p className="text-xs text-muted-foreground">{stats.warnings[0]}</p> : null}
      {imp.status === 'done' && <Button className="w-fit" onClick={onDone}>{doneLabel} <ArrowRightIcon /></Button>}
    </div>
  )
}
