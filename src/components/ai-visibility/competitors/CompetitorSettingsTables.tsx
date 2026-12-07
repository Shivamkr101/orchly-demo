'use client'
import { PencilIcon, TrashIcon, PlusIcon } from '@heroicons/react/24/outline'

/**
 * Tracked Brands and Suggestions on the AI-visibility settings page, both on the shared DataTable so
 * the two views cannot drift apart.
 */

import React, { useMemo, useState } from 'react'
import Image from 'next/image'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

import { getFaviconUrl } from '@/lib/favicon'

export interface CompetitorRow {
  id: string
  name: string
  domain: string
  aliases?: string[]
  alias_domains?: string[]
}

export type AliasField = 'aliases' | 'alias_domains'

export interface SuggestionRow {
  id: string
  name: string
  domain: string
  mention_count: number
}

/** Favicon + name, shared by both tables so a brand looks the same in each. */
function BrandCell({ name, domain }: { name: string; domain: string }) {
  return (
    <div className="flex w-full min-w-0 items-center gap-3 overflow-hidden">
      <Image
        src={getFaviconUrl(domain)}
        alt=""
        width={20}
        height={20}
        className="shrink-0 rounded-sm"
        unoptimized
      />
      <span className="truncate text-sm text-foreground">{name}</span>
    </div>
  )
}

/** Saves one inline alias edit and returns the stored row (domains come back normalised). */
export async function saveCompetitorAliases(id: string, field: AliasField, next: string[]): Promise<CompetitorRow> {
  const res = await fetch(`/api/ai-visibility/competitors/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ [field]: next }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Could not save')
  return data.competitor
}

/** Shown in the cell before the rest collapse into a "+N" count; the edit dialog lists them all. */
const VISIBLE_TAGS = 2

/**
 * Other names or other domains, edited in the row: × removes a tag, + opens a small input where
 * Enter adds (commas add several) and Escape cancels. Saving is the caller's, so it stays one PUT.
 */
function InlineTags({ values, placeholder, onChange }: {
  values: string[]
  placeholder: string
  onChange?: (next: string[]) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const added = (draft ?? '').split(',').map((v) => v.trim()).filter(Boolean)
    const next = [...values, ...added.filter((v) => !values.some((x) => x.toLowerCase() === v.toLowerCase()))]
    setDraft(null)
    if (next.length !== values.length) onChange?.(next)
  }
  const hidden = values.length - VISIBLE_TAGS
  return (
    <div className="flex min-w-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
      {values.slice(0, VISIBLE_TAGS).map((v) => (
        <Badge
          key={v}
          className="min-w-0"
          onRemove={onChange ? () => onChange(values.filter((x) => x !== v)) : undefined}
          removeLabel={`Remove ${v}`}
        >
          <span className="truncate">{v}</span>
        </Badge>
      ))}
      {hidden > 0 && <Badge title={values.slice(VISIBLE_TAGS).join(', ')}>+{hidden}</Badge>}
      {onChange && (draft === null ? (
        <Button variant="ghost" size="icon-xs" aria-label={placeholder} onClick={() => setDraft('')}>
          <PlusIcon />
        </Button>
      ) : (
        <input
          autoFocus
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit() }
            if (e.key === 'Escape') setDraft(null)
          }}
          className="h-6 w-32 min-w-0 rounded-md border border-border bg-background px-2 text-xs outline-none focus:border-foreground-secondary"
        />
      ))}
    </div>
  )
}

export function TrackedBrandsTable({
  rows, loading, toolbar, onEdit, onDelete, onAliasesChange,
}: {
  rows: CompetitorRow[]
  loading?: boolean
  toolbar?: React.ReactNode
  onEdit: (row: CompetitorRow) => void
  onDelete: (id: string) => void
  /** Saves an inline alias edit. Omit for a read-only table (sample mode). */
  onAliasesChange?: (id: string, field: AliasField, next: string[]) => void
}) {
  const columns = useMemo<ColumnDef<CompetitorRow, unknown>[]>(() => [
    {
      id: 'name',
      accessorKey: 'name',
      header: 'Competitor',
      size: 200,
      meta: { label: 'Competitor', info: 'A brand you track alongside your own. Tracked brands appear on the leaderboard, the heat map and every share-of-voice figure.' },
      cell: ({ row }) => <BrandCell name={row.original.name} domain={row.original.domain} />,
    },
    {
      id: 'domain',
      accessorKey: 'domain',
      header: 'Domain',
      size: 170,
      meta: { label: 'Domain', info: 'Used to recognise the brand in answers and to tell its own pages apart from third-party coverage of it.' },
      cell: ({ row }) => <span className="truncate text-sm text-foreground-secondary">{row.original.domain}</span>,
    },
    {
      id: 'aliases',
      header: 'Other names',
      size: 190,
      enableSorting: false,
      meta: { label: 'Other names', info: 'Other names AI answers use for this brand, such as a product name or a short form. Mentions under any of them count toward this brand.' },
      cell: ({ row }) => (
        <InlineTags
          values={row.original.aliases ?? []}
          placeholder="Add name"
          onChange={onAliasesChange && ((next) => onAliasesChange(row.original.id, 'aliases', next))}
        />
      ),
    },
    {
      id: 'alias_domains',
      header: 'Other domains',
      size: 190,
      enableSorting: false,
      meta: { label: 'Other domains', info: 'Subdomains or other sites this brand owns. Citations of any of them count as the brand\'s own pages.' },
      cell: ({ row }) => (
        <InlineTags
          values={row.original.alias_domains ?? []}
          placeholder="Add domain"
          onChange={onAliasesChange && ((next) => onAliasesChange(row.original.id, 'alias_domains', next))}
        />
      ),
    },
    {
      id: 'actions',
      header: '',
      size: 80,
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right', label: 'Actions' },
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
          <Button variant="ghost" size="icon-sm" aria-label="Edit" onClick={() => onEdit(row.original)}>
            <PencilIcon />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Delete" onClick={() => onDelete(row.original.id)}>
            <TrashIcon />
          </Button>
        </div>
      ),
    },
  ], [onEdit, onDelete, onAliasesChange])

  const onExport = () => exportToCsv('tracked-competitors', [
    { key: 'name', label: 'Competitor' },
    { key: 'domain', label: 'Domain' },
    { key: 'aliases', label: 'Other names' },
    { key: 'alias_domains', label: 'Other domains' },
  ], rows.map((r) => ({ ...r, aliases: (r.aliases ?? []).join(', '), alias_domains: (r.alias_domains ?? []).join(', ') })))

  return (
    <DataTable<CompetitorRow>
        columns={columns}
        rows={rows}
        loading={loading}
        getRowId={(r) => r.id}
        pageSize={25}
        searchable
        searchPlaceholder="Search competitors…"
        toolbar={toolbar}
        toolbarRight={<ExportButton onClick={onExport} />}
        empty={{ title: 'No competitors yet', description: 'Add one and every chart gains a line to compare you against.' }}
      />
  )
}

export function BrandSuggestionsTable({
  rows, loading, trackingDomain, onTrack,
}: {
  rows: SuggestionRow[]
  loading?: boolean
  /** Domain currently being added, so its button can show progress. */
  trackingDomain?: string | null
  onTrack: (row: SuggestionRow) => void
}) {
  const columns = useMemo<ColumnDef<SuggestionRow, unknown>[]>(() => [
    {
      id: 'name',
      accessorKey: 'name',
      header: 'Brand',
      size: 300,
      meta: { label: 'Brand', info: 'A brand found in your AI answers that you are not tracking yet. These are discovered from real responses, not guessed from a category list.' },
      cell: ({ row }) => <BrandCell name={row.original.name} domain={row.original.domain} />,
    },
    {
      id: 'domain',
      accessorKey: 'domain',
      header: 'Domain',
      size: 240,
      meta: { label: 'Domain' },
      cell: ({ row }) => <span className="truncate text-sm text-foreground-secondary">{row.original.domain}</span>,
    },
    {
      id: 'mention_count',
      accessorKey: 'mention_count',
      header: 'Mentions (30d)',
      size: 150,
      meta: {
        align: 'center',
        label: 'Mentions (30d)',
        info: 'How often this brand appeared in your answers over the last 30 days. A high count is a brand competing for the same questions as you.',
      },
      cell: ({ row }) => (
        <div className="flex justify-center">
          <Badge tone="blue" className="tabular-nums">{row.original.mention_count.toLocaleString()}</Badge>
        </div>
      ),
    },
    {
      id: 'actions',
      header: '',
      size: 120,
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right', label: 'Actions' },
      cell: ({ row }) => (
        <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="secondary"
            onClick={() => onTrack(row.original)}
            disabled={trackingDomain === row.original.domain}
            size="sm"
          >
            {trackingDomain === row.original.domain ? 'Tracking…' : (
              <>
                <PlusIcon />
                Track
              </>
            )}
          </Button>
        </div>
      ),
    },
  ], [trackingDomain, onTrack])

  const onExport = () => exportToCsv('brand-suggestions', [
    { key: 'name', label: 'Brand' },
    { key: 'domain', label: 'Domain' },
    { key: 'mention_count', label: 'Mentions (30d)' },
  ], rows)

  return (
    <DataTable<SuggestionRow>
        columns={columns}
        rows={rows}
        loading={loading}
        getRowId={(r) => r.id}
        pageSize={25}
        initialSort={{ colId: 'mention_count', dir: 'desc' }}
        searchable
        searchPlaceholder="Search brands…"
        toolbarRight={<ExportButton onClick={onExport} />}
        empty={{ title: 'No new brands yet', description: 'Brands we spot in your answers but are not tracking show up here.' }}
      />
  )
}
