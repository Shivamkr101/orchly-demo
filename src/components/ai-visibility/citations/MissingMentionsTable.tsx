'use client'
import { CheckCircleIcon, XCircleIcon } from '@heroicons/react/24/solid'

import React, { useState } from 'react'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { usePromptScope, appendPromptScope } from '@/hooks/useAIVisibilityData'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { Combobox } from '@/components/ui/combobox'
import Image from 'next/image'
import { getFaviconUrl } from '@/lib/favicon'
import { cn } from '@/lib/utils'
import { CitationPageDrawer } from './CitationPageDrawer'
import { Pager } from '@/components/ui/pager'

interface MissingMentionsTableProps {
  selectedTopic: string
  dateRange: { start_date: string; end_date: string }
  selectedModel: string
  workspaceId?: string
}

interface UrlMention {
  url: string
  domain: string
  title: string | null
  citationCount: number
  favicon: string
  mentions: Record<string, boolean | null> // { "own_brand": boolean, "competitor_domain": boolean }
}

interface Competitor {
  id: string
  name: string
  domain: string
}

/** Found, checked and absent, or not scanned yet: one cell of the brand matrix, explained on hover. */
function MentionMark({ state, help }: { state: boolean | null | undefined; help: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex cursor-help items-center justify-center">
          <div className={cn('flex size-8 items-center justify-center rounded-full', state === true ? 'tone-green bg-tone' : state === false ? 'bg-selected' : 'bg-muted')}>
            {state === true
              ? <CheckCircleIcon className="size-4.5 text-tone-fg" />
              : state === false
                ? <XCircleIcon className="size-4.5 text-muted-foreground" />
                : <span className="text-xs text-muted-foreground">-</span>}
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent>{help}</TooltipContent>
    </Tooltip>
  )
}

/* The URL column stays put while the brand columns scroll under it. */
const STICKY_COL = 'sticky left-0 bg-background shadow-[inset_-1px_0_0_var(--color-border)]'

interface MissingMentionsData {
  urls: UrlMention[]
  competitors: Competitor[]
  primaryBrand: {
    name: string | null
    domain: string | null
  }
}

export function MissingMentionsTable({
  selectedTopic,
  dateRange,
  selectedModel,
  workspaceId,
}: MissingMentionsTableProps) {
  const [currentPage, setCurrentPage] = useState(1)
  const [mentionedBrands, setMentionedBrands] = useState<string[]>([]) // Array of brand domains that should be mentioned
  const [notMentionedBrands, setNotMentionedBrands] = useState<string[]>([]) // Array of brand domains that should NOT be mentioned
  const [drawerUrl, setDrawerUrl] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const rowsPerPage = 10

  // Reset page when filters change
  React.useEffect(() => {
    setCurrentPage(1)
  }, [selectedTopic, dateRange, selectedModel, workspaceId, mentionedBrands, notMentionedBrands])
  
  // Fetch ALL missing mentions data (client-side pagination like other tabs)
  const promptScope = usePromptScope(workspaceId)
  const sampleMode = useSampleMode()
  const { data, isLoading } = useQuery<MissingMentionsData>({
    queryKey: ['missing-mentions', selectedTopic, dateRange.start_date, dateRange.end_date, selectedModel, workspaceId, mentionedBrands, notMentionedBrands, promptScope || null, sampleMode],
    queryFn: async ({ signal }) => {
      if (sampleMode) return sample('ai-visibility.missingMentions', selectedModel, mentionedBrands, notMentionedBrands)
      const params = new URLSearchParams({
        topic_id: selectedTopic,
        start_date: dateRange.start_date,
        end_date: dateRange.end_date,
        model: selectedModel,
      })
      
      if (workspaceId) {
        params.append('workspace_id', workspaceId)
      }
      appendPromptScope(params, promptScope)
      
      // Add filter parameters
      if (mentionedBrands.length > 0) {
        params.append('mentioned_brands', mentionedBrands.join(','))
      }
      if (notMentionedBrands.length > 0) {
        params.append('not_mentioned_brands', notMentionedBrands.join(','))
      }
      
      const response = await fetch(`/api/ai-visibility/citations/missing-mentions?${params}`, { signal })
      if (!response.ok) {
        throw new Error('Failed to fetch missing mentions')
      }
      return response.json()
    },
    enabled: sampleMode || (!!workspaceId && !!dateRange.start_date && !!dateRange.end_date),
    staleTime: 2 * 60 * 1000, // Cache for 2 minutes
    placeholderData: keepPreviousData,
  })

  // Client-side pagination (like other tabs) - ensures consistency
  const allUrls = data?.urls || []
  const totalCount = allUrls.length
  const paginatedUrls = allUrls.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage)

  if (isLoading) {
    return (
      <Card className="overflow-hidden">
        <div className="relative max-h-175 overflow-auto">
          <Table>
            <TableHeader className="sticky top-0 z-20 bg-background">
              <TableRow>
                <TableHead className={cn(STICKY_COL, 'z-30 min-w-75')}>
                  <Skeleton className="h-4 w-16" />
                </TableHead>
                {Array.from({ length: 5 }).map((_, i) => (
                  <TableHead key={i} className="w-30 text-center">
                    <div className="flex flex-col items-center gap-1">
                      <Skeleton className="h-4 w-16" />
                      <Skeleton className="h-3 w-12" />
                    </div>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {Array.from({ length: rowsPerPage }).map((_, rowIdx) => (
                <TableRow key={rowIdx}>
                  <TableCell className={cn(STICKY_COL, 'z-10')}>
                    <div className="flex min-w-0 items-center gap-3">
                      <Skeleton className="size-5 shrink-0" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-3 w-2/3" />
                      </div>
                    </div>
                  </TableCell>
                  {Array.from({ length: 5 }).map((_, colIdx) => (
                    <TableCell key={colIdx} className="text-center">
                      <div className="flex items-center justify-center">
                        <Skeleton className="size-8 rounded-full" />
                      </div>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    )
  }

  // Build brand options even if data is not loaded yet (for filters)
  const competitors = data?.competitors || []
  const primaryBrand = data?.primaryBrand || { name: null, domain: null }

  // Build columns: URL, Own Brand, then all competitors
  const allBrands = [
    { type: 'own_brand', name: primaryBrand.name || 'Own Brand', domain: primaryBrand.domain || 'own_brand' },
    ...competitors.map(c => ({ type: 'competitor', name: c.name, domain: c.domain }))
  ]

  // Build options for multi-select filters with grouping
  // Use primary brand domain as value for own brand to match API expectations
  const ownBrandOption = primaryBrand.domain ? {
    value: primaryBrand.domain,
    label: primaryBrand.name || 'Own Brand',
    icon: getFaviconUrl(primaryBrand.domain),
    group: 'Your Brand'
  } : null

  const competitorOptions = competitors.map(comp => ({
    value: comp.domain,
    label: comp.name,
    icon: getFaviconUrl(comp.domain),
    group: 'Competitors'
  }))

  const brandOptions = [
    ...(ownBrandOption ? [ownBrandOption] : []),
    ...competitorOptions
  ]

  const urls = data?.urls || []

  return (
    <>
      <Card className="overflow-hidden">
        <div className="flex items-center justify-end gap-4 border-b border-border px-4 py-3">
          <Combobox multiple
            options={brandOptions}
            value={mentionedBrands}
            onValueChange={setMentionedBrands}
            placeholder="Mentioned brands..."
            active={mentionedBrands.length > 0}
            className="max-w-62.5"
          />
          <Combobox multiple
            options={brandOptions}
            value={notMentionedBrands}
            onValueChange={setNotMentionedBrands}
            placeholder="Not mentioned brands..."
            active={notMentionedBrands.length > 0}
            className="max-w-62.5"
          />
          {(mentionedBrands.length > 0 || notMentionedBrands.length > 0) && (
            <Button
              variant="ghost"
              onClick={() => {
                setMentionedBrands([])
                setNotMentionedBrands([])
              }}
            >
              Clear Filters
            </Button>
          )}
        </div>
        {urls.length === 0 ? (
          /* This is a bespoke table, so it hand-renders the table variant. The brand filters above
             it belong to this card, so an empty result says which of the two it is. */
          <EmptyState
            variant="table"
            title="No cited pages yet"
            description="Pages that AI answers cite appear here, with the brands each one mentions."
            filtered={mentionedBrands.length > 0 || notMentionedBrands.length > 0}
            onClearFilters={() => { setMentionedBrands([]); setNotMentionedBrands([]) }}
          />
        ) : (
          <div className="relative max-h-175 overflow-auto">
            <Table>
              <TableHeader className="sticky top-0 z-20 bg-background">
                <TableRow>
                  <TableHead className={cn(STICKY_COL, 'z-30 w-75 min-w-75 max-w-75')}>URL</TableHead>
                  <TableHead className="w-20 text-center">Content</TableHead>
                  {allBrands.map((brand) => (
                    <TableHead key={brand.domain} className="w-30 text-center">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <div className="flex cursor-help items-center justify-center gap-1.5">
                            <Image src={getFaviconUrl(brand.domain)} alt="" width={16} height={16} className="rounded-sm" unoptimized />
                            <span className="max-w-20 truncate text-xs">{brand.name}</span>
                          </div>
                        </TooltipTrigger>
                        <TooltipContent>{brand.name}</TooltipContent>
                      </Tooltip>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedUrls.map((urlEntry, idx) => (
                  <TableRow key={idx}>
                    <TableCell className={cn(STICKY_COL, 'z-10 max-w-75')}>
                      <div className="flex min-w-0 items-center gap-3">
                        <Image src={urlEntry.favicon} alt="" width={20} height={20} className="shrink-0 rounded-sm" unoptimized />
                        <div className="min-w-0 flex-1">
                          <a
                            href={urlEntry.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block truncate text-sm font-medium text-foreground hover:text-interactive"
                            title={urlEntry.url}
                          >
                            {urlEntry.title || urlEntry.url}
                          </a>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">
                            {urlEntry.domain} • {urlEntry.citationCount} citation{urlEntry.citationCount !== 1 ? 's' : ''}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-center">
                      {urlEntry.mentions['own_brand'] !== null && urlEntry.mentions['own_brand'] !== undefined ? (
                        <Button variant="link" onClick={() => { setDrawerUrl(urlEntry.url); setDrawerOpen(true) }}>View</Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">-</span>
                      )}
                    </TableCell>
                    <TableCell className="text-center">
                      <MentionMark
                        state={urlEntry.mentions['own_brand']}
                        help={
                          urlEntry.mentions['own_brand'] === true
                            ? 'Your brand was found mentioned in the content of this URL. This is a positive signal for brand visibility in AI responses.'
                            : urlEntry.mentions['own_brand'] === false
                              ? 'This URL was checked and your brand was not found in its content. This is a missed opportunity: consider reaching out to get your brand mentioned here.'
                              : "This URL hasn't been checked for brand mentions yet. Our system automatically scans citation URLs to detect if your brand or competitors are mentioned. Results typically appear within 24 hours after a citation is first detected."
                        }
                      />
                    </TableCell>
                    {competitors.map((competitor) => (
                      <TableCell key={competitor.id} className="text-center">
                        <MentionMark
                          state={urlEntry.mentions[competitor.domain]}
                          help={
                            urlEntry.mentions[competitor.domain] === true
                              ? `${competitor.name} was found mentioned in the content of this URL. This competitor is getting visibility while your brand is not.`
                              : urlEntry.mentions[competitor.domain] === false
                                ? `This URL was checked and ${competitor.name} was not found in its content. Neither your brand nor this competitor is mentioned here.`
                                : `This URL hasn't been checked for ${competitor.name} mentions yet. Our system automatically scans citation URLs to detect if your brand or competitors are mentioned. Results typically appear within 24 hours after a citation is first detected.`
                          }
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {urls.length > 0 && (
          <Pager page={currentPage} pageSize={rowsPerPage} total={totalCount} onPage={setCurrentPage} noun="entries" className="border-t border-border px-4 py-3" />
        )}
      </Card>
      <CitationPageDrawer
        url={drawerUrl}
        workspaceId={workspaceId}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
      />
    </>
  )
}
