'use client'

import React, { useState } from 'react'
import { useParams } from 'next/navigation'
import { cn } from '@/lib/utils'
import { PageBody } from '@/components/ui/page'
import { SegmentedControl } from '@/components/ui/segmented'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { useOrganicStatus } from './gsc/useGscData'
import { OrganicIndexingView } from './gsc/OrganicIndexingView'
import { BingIndexingView, useBingIndexing } from './bing/BingIndexingView'

// Indexing tab: Google (coverage states) vs Bing (crawl-health + index count). The source toggle
// only appears when Bing is connected; otherwise it is just the GSC view.
export function OrganicIndexingTabs() {
  const slug = useParams().workspaceSlug as string
  const { data: status } = useOrganicStatus(slug)
  const [source, setSource] = useState<'gsc' | 'bing'>('gsc')
  const showToggle = !!status?.bing
  const bingLatest = useBingIndexing(slug, source === 'bing').data?.latest

  const view = showToggle && source === 'bing' ? <BingIndexingView /> : <OrganicIndexingView />
  if (!showToggle) return <PageBody>{view}</PageBody>

  // The source toggle sits close above the view it switches.
  return (
    <PageBody>
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Source:</span>
            <SegmentedControl
              size="sm"
              value={source}
              onChange={setSource}
              options={([
                ['gsc', 'Google', '/provider-logos/google-search-console-icon.webp'],
                ['bing', 'Bing', '/provider-logos/Bing.svg'],
              ] as const).map(([s, label, logo]) => ({
                value: s,
                title: label,
                label: (
                  <>
                    <img src={logo} alt="" className={cn('size-3.5 shrink-0 object-contain transition-opacity', source !== s && 'opacity-60')} />
                    {label}
                  </>
                ),
              }))}
            />
          </div>
          {source === 'bing' && bingLatest && (
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="cursor-help border-b border-dotted border-border-strong">
                      <span className="font-medium text-foreground">{bingLatest.in_index ?? '–'}</span> in Bing index
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    Total pages currently in Bing&apos;s index. These can appear in Bing, and are reachable by Copilot &amp; ChatGPT Search.
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="cursor-help border-b border-dotted border-border-strong">
                      <span className="font-medium text-foreground">{bingLatest.crawled_pages ?? '–'}</span> crawled/day
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    Pages Bing&apos;s crawler fetched on the most recent day (not all pages are recrawled every day).
                  </TooltipContent>
                </Tooltip>
              </div>
          )}
        </div>
        {view}
      </div>
    </PageBody>
  )
}
