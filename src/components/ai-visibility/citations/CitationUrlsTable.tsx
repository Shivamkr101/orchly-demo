'use client'

/**
 * Citations grouped by URL (the "All URLs" and "My Pages" views), on the shared DataTable.
 */

import React, { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'

import { BrandMentionCell, ContentTypeBadge, SourceCell, formatContentType } from './citationCells'
import { useHoverIntent } from '../hover-intent'

export interface CitationUrlRow {
  url: string
  domain?: string
  title?: string
  citationCount: number
  avgPosition?: number
  contentType?: string
  sourceType?: string
  platforms?: string[]
  mentionsBrand?: boolean | null
  usedPercentage: number
}

export function CitationUrlsTable({
  rows, loading, refreshing, primaryBrandDomain, toolbar, toolbarRight, subToolbar, onSearchChange, onExport, onOpenSource, onViewContent, onSourceIntent,
  searchAlign = 'right', pinFirstColumn = false,
}: {
  /** Where the search box sits in the toolbar. */
  searchAlign?: 'left' | 'right'
  /** Keep the source column in view while the others scroll sideways (narrow frames). */
  pinFirstColumn?: boolean
  rows: CitationUrlRow[]
  loading?: boolean
  /** Rows on screen are from the previous filter while new ones load. */
  refreshing?: boolean
  /** The pointer rested on a row's source: warm its drawer. */
  onSourceIntent?: (row: CitationUrlRow) => void
  primaryBrandDomain?: string
  toolbar?: React.ReactNode
  /** Rendered at the right of the toolbar, before Export and Columns. */
  toolbarRight?: React.ReactNode
  /** A second toolbar row, used for the filter bar. */
  subToolbar?: React.ReactNode
  /** Hand the query up for a server-side search instead of filtering the loaded rows. */
  onSearchChange?: (q: string) => void
  /** Replaces the built-in CSV of loaded rows, e.g. with a server-streamed full export. */
  onExport?: () => void
  onOpenSource: (row: CitationUrlRow) => void
  onViewContent: (url: string) => void
}) {
  const hover = useHoverIntent()
  const columns = useMemo<ColumnDef<CitationUrlRow, unknown>[]>(() => [
    {
      id: 'content',
      accessorKey: 'title',
      header: 'Content',
      size: 520,
      meta: {
        label: 'Content',
        info: 'The page an AI answer linked to. Click the title to open it, or Expand for everything we know about the page.',
      },
      cell: ({ row }) => (
        <div className="flex w-full min-w-0" {...(onSourceIntent ? hover(() => onSourceIntent(row.original)) : {})}>
        <SourceCell
          url={row.original.url}
          title={row.original.title}
          domain={row.original.domain}
          citations={row.original.citationCount}
          onExpand={() => onOpenSource(row.original)}
        />
        </div>
      ),
    },
    {
      id: 'contentType',
      accessorKey: 'contentType',
      header: 'Content Type',
      size: 190,
      meta: {
        align: 'center',
        label: 'Content Type',
        info: 'What kind of page this is: a comparison, a how-to, a pricing page and so on. The format models reach for most is the format worth writing next.',
      },
      cell: ({ row }) => <div className="flex justify-center"><ContentTypeBadge contentType={row.original.contentType} /></div>,
    },
    {
      id: 'usedPercentage',
      accessorKey: 'usedPercentage',
      header: 'Frequency',
      size: 130,
      meta: {
        align: 'right',
        label: 'Frequency',
        info: {
          body: 'How often this page was cited across the answers in view.',
          formula: '(Answers Citing This Page / Answers in View) × 100',
        },
      },
      cell: ({ row }) => <span className="text-sm font-medium text-foreground">{row.original.usedPercentage}%</span>,
    },
    {
      id: 'mentionsBrand',
      accessorKey: 'mentionsBrand',
      header: 'Brand Mentioned',
      size: 200,
      meta: {
        align: 'center',
        label: 'Brand Mentioned',
        info: 'Whether your brand appears on the cited page itself. Pages that rank without mentioning you are the outreach list.',
      },
      cell: ({ row }) => (
        <BrandMentionCell
          mentionsBrand={row.original.mentionsBrand}
          domain={row.original.domain}
          primaryBrandDomain={primaryBrandDomain}
        />
      ),
    },
    {
      id: 'view',
      header: 'Content',
      size: 100,
      enableSorting: false,
      meta: {
        align: 'center',
        label: 'View',
        info: 'Opens the page text as we captured it, so you can read exactly what the model drew on even if the page later changes. Captures are refreshed every 90 days, so recent edits may not show. A dash means not captured yet.',
      },
      cell: ({ row }) => (
        row.original.mentionsBrand != null ? (
          <div className="text-center">
            <Button variant="link" onClick={(e) => { e.stopPropagation(); onViewContent(row.original.url) }}>
              View
            </Button>
          </div>
        ) : (
          <div className="text-center text-xs text-muted-foreground">-</div>
        )
      ),
    },
  ], [primaryBrandDomain, onOpenSource, onViewContent, onSourceIntent, hover])

  const exportLoadedRows = () => exportToCsv('citations-by-url', [
    { key: 'title', label: 'Title' },
    { key: 'url', label: 'URL' },
    { key: 'domain', label: 'Domain' },
    { key: 'citationCount', label: 'Citations' },
    { key: 'usedPercentage', label: 'Frequency %' },
    { key: 'contentType', label: 'Content Type' },
    { key: 'mentionsBrand', label: 'Brand Mentioned' },
  ], rows.map((r) => ({
    ...r,
    contentType: r.contentType ? formatContentType(r.contentType) : '',
    mentionsBrand: r.mentionsBrand == null ? 'Not scanned' : r.mentionsBrand ? 'Yes' : 'No',
  })))

  return (
    <DataTable<CitationUrlRow>
      columns={columns}
        rows={rows}
        loading={loading}
        refreshing={refreshing}
        getRowId={(r) => r.url}
        pageSize={25}
        rowHeight={64}
        initialSort={{ colId: 'usedPercentage', dir: 'desc' }}
        toolbar={toolbar}
        subToolbar={subToolbar}
        searchable
        searchAlign={searchAlign}
        pinFirstColumn={pinFirstColumn}
        onSearchChange={onSearchChange}
        searchPlaceholder="Search pages…"
        stickyHeader
        toolbarRight={
          <>
            {toolbarRight}
            <ExportButton onClick={onExport ?? exportLoadedRows} />
          </>
        }
        empty={{ title: 'No citations yet', description: 'Pages appear here once an AI answer links to one.' }}
      />
  )
}
