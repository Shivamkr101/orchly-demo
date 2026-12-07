'use client'

/**
 * Citations grouped by domain (the "All Sources" view), on the shared DataTable.
 *
 * Each row expands into the pages cited on that domain, fetched when the row opens rather than up
 * front.
 */

import React, { useMemo } from 'react'
import Image from 'next/image'
import { DataTable, ExportButton, exportToCsv, type ColumnDef } from '@/components/ui/data-table'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { getFaviconUrl } from '@/lib/favicon'

import { BrandMentionCell, ContentTypeBadge, RowActions, SourceCell, formatContentType } from './citationCells'
import { useHoverIntent } from '../hover-intent'

/** A page cited on a domain. Older payloads name the count citationCount, the type semanticSourceType. */
export interface CitedPage {
  url: string
  title?: string
  citations?: number
  citationCount?: number
  avgPosition?: number
  contentType?: string
  sourceType?: string
  semanticSourceType?: string
  platformsUsed?: string[]
  platforms?: string[]
  firstSeen?: string
  mentionsBrand?: boolean | null
  usedPercentage?: number
}

export interface CitationDomainRow {
  domain: string
  totalCitations?: number
  uniquePages?: number
  usedPercentage: number
  sourceType?: string
  contentType?: string
  mentionsBrand?: boolean | null
  pages?: CitedPage[]
}

/** The pages cited on one domain. Rendered only while the row is open. */
function DomainPages({
  domain, pages, loading, primaryBrandDomain, onOpenSource,
}: {
  domain: string
  pages: CitedPage[]
  loading: boolean
  primaryBrandDomain?: string
  onOpenSource: (url: string) => void
}) {
  if (loading) {
    return (
      <div className="space-y-2 px-6 py-4">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}
      </div>
    )
  }
  if (!pages.length) {
    return (
      <EmptyState
        variant="section"
        height="fit"
        art="document"
        title="No pages yet"
      />
    )
  }

  return (
    <div className="divide-y divide-border py-1 pl-12 pr-4">
      {pages.map((page) => {
        const citations = page.citations || page.citationCount || 0
        return (
          <div key={page.url} className="group/row flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <SourceCell
                url={page.url}
                title={page.title}
                domain={domain}
                citations={citations}
                onExpand={() => onOpenSource(page.url)}
              />
            </div>
            <div className="flex w-45 shrink-0 justify-center">
              <ContentTypeBadge contentType={page.contentType} />
            </div>
            <div className="w-30 shrink-0 text-right text-sm text-foreground">
              {page.usedPercentage ?? 0}%
            </div>
            <div className="w-50 shrink-0">
              <BrandMentionCell
                mentionsBrand={page.mentionsBrand}
                domain={domain}
                primaryBrandDomain={primaryBrandDomain}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function CitationDomainsTable({
  rows, loading, primaryBrandDomain, toolbar, toolbarRight, subToolbar, onSearchChange, onExport,
  pagesByDomain, loadingDomains, onExpandDomain, onOpenSource, onSourceIntent, refreshing,
  searchAlign = 'right', pinFirstColumn = false,
}: {
  /** Where the search box sits in the toolbar. */
  searchAlign?: 'left' | 'right'
  /** Keep the source column in view while the others scroll sideways (narrow frames). */
  pinFirstColumn?: boolean
  rows: CitationDomainRow[]
  loading?: boolean
  /** Rows on screen are from the previous filter while new ones load. */
  refreshing?: boolean
  /** The pointer rested on a row's source: warm its drawer. */
  onSourceIntent?: (source: { domain: string }) => void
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
  pagesByDomain: Record<string, CitedPage[]>
  loadingDomains: Set<string>
  onExpandDomain: (domain: string) => void
  onOpenSource: (source: { domain: string; url?: string }) => void
}) {
  const hover = useHoverIntent()
  const columns = useMemo<ColumnDef<CitationDomainRow, unknown>[]>(() => [
    {
      id: 'domain',
      accessorKey: 'domain',
      header: 'Source',
      size: 460,
      meta: {
        label: 'Source',
        info: 'A website AI answers linked to. Expand to see its pages. We store each cited page so you can read what the model drew on, refreshed every 90 days.',
      },
      cell: ({ row }) => (
        <div className="flex w-full min-w-0 items-center gap-3 overflow-hidden" {...(onSourceIntent ? hover(() => onSourceIntent({ domain: row.original.domain })) : {})}>
          <Image
            src={getFaviconUrl(row.original.domain)}
            alt=""
            width={24}
            height={24}
            className="shrink-0 rounded-sm"
            unoptimized
          />
          <span className="truncate text-sm text-foreground">{row.original.domain}</span>
          <RowActions
            link={`https://${row.original.domain}`}
            onExpand={() => onOpenSource({ domain: row.original.domain })}
          />
        </div>
      ),
    },
    {
      id: 'sourceType',
      accessorKey: 'sourceType',
      header: 'Source Type',
      size: 180,
      meta: {
        align: 'center',
        label: 'Source Type',
        info: 'What kind of site this is, such as a review site, a forum, news or a vendor’s own docs. Tells you where the models go looking.',
      },
      cell: ({ row }) => <div className="flex justify-center"><ContentTypeBadge contentType={row.original.sourceType} /></div>,
    },
    {
      id: 'contentType',
      accessorKey: 'contentType',
      header: 'Content Type',
      size: 180,
      meta: {
        align: 'center',
        label: 'Content Type',
        info: 'The most common kind of page cited on this domain: a comparison, a how-to, a listicle and so on.',
      },
      cell: ({ row }) => <div className="flex justify-center"><ContentTypeBadge contentType={row.original.contentType} /></div>,
    },
    {
      id: 'usedPercentage',
      accessorKey: 'usedPercentage',
      header: 'Frequency',
      size: 120,
      meta: {
        align: 'right',
        label: 'Frequency',
        info: {
          body: 'How often this domain was cited across the answers in view.',
          formula: '(Answers Citing This Domain / Answers in View) × 100',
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
        info: 'Whether your brand appears on this domain. Domains the models trust that never mention you are the outreach list.',
      },
      cell: ({ row }) => (
        <BrandMentionCell
          mentionsBrand={row.original.mentionsBrand}
          domain={row.original.domain}
          primaryBrandDomain={primaryBrandDomain}
        />
      ),
    },
  ], [primaryBrandDomain, onOpenSource, onSourceIntent, hover])

  const exportLoadedRows = () => exportToCsv('citations-by-domain', [
    { key: 'domain', label: 'Domain' },
    { key: 'totalCitations', label: 'Citations' },
    { key: 'uniquePages', label: 'Unique Pages' },
    { key: 'usedPercentage', label: 'Frequency %' },
    { key: 'sourceType', label: 'Source Type' },
    { key: 'contentType', label: 'Content Type' },
    { key: 'mentionsBrand', label: 'Brand Mentioned' },
  ], rows.map((r) => ({
    ...r,
    sourceType: r.sourceType ? formatContentType(r.sourceType) : '',
    contentType: r.contentType ? formatContentType(r.contentType) : '',
    mentionsBrand: r.mentionsBrand == null ? 'Not scanned' : r.mentionsBrand ? 'Yes' : 'No',
  })))

  return (
    <DataTable<CitationDomainRow>
        columns={columns}
        rows={rows}
        loading={loading}
        refreshing={refreshing}
        getRowId={(r) => r.domain}
        pageSize={25}
        initialSort={{ colId: 'usedPercentage', dir: 'desc' }}
        toolbar={toolbar}
        subToolbar={subToolbar}
        searchable
        searchAlign={searchAlign}
        pinFirstColumn={pinFirstColumn}
        onSearchChange={onSearchChange}
        searchPlaceholder="Search domains…"
        stickyHeader
        toolbarRight={
          <>
            {toolbarRight}
            <ExportButton onClick={onExport ?? exportLoadedRows} />
          </>
        }
        empty={{ title: 'No citations yet', description: 'Domains appear here once an AI answer quotes a source.' }}
        onRowExpand={(r) => onExpandDomain(r.domain)}
        renderSubRow={(r) => (
          <DomainPages
            domain={r.domain}
            pages={pagesByDomain[r.domain] ?? r.pages ?? []}
            loading={loadingDomains.has(r.domain)}
            primaryBrandDomain={primaryBrandDomain}
            onOpenSource={(url) => onOpenSource({ domain: r.domain, url })}
          />
        )}
      />
  )
}
