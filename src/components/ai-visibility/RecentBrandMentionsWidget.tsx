'use client'
import { ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'

import React, { useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { useParams } from 'next/navigation'
import { goToTab } from './tab-loaders'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { format, parseISO } from 'date-fns'
import Image from 'next/image'
import { getBrandFavicon } from '@/lib/favicon'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { useBrandFilter } from './BrandFilterContext'
import { InfoTip } from '@/components/ui/info-tip'
import { platformLogo, platformName } from '@/lib/platforms'
import type { BrandMention } from './RecentMentionDrawer'

// The answer drawer carries the markdown renderer; it loads the first time a mention is opened.
const RecentMentionDrawer = dynamic(() => import('./RecentMentionDrawer').then((m) => m.RecentMentionDrawer), { ssr: false })

interface RecentBrandMentionsWidgetProps {
  data?: BrandMention[]
  primaryBrandName?: string
  primaryBrandDomain?: string
}

export function RecentBrandMentionsWidget({ data, primaryBrandName, primaryBrandDomain }: RecentBrandMentionsWidgetProps) {
  const params = useParams()
  const workspaceSlug = params.workspaceSlug as string
  const [selectedMention, setSelectedMention] = useState<BrandMention | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)

  // When simulating another brand's view, the heading (favicon + name) must reflect THAT brand;
  // the mention data already does. The own-brand props are the fallback when not simulating.
  const brandFilter = useBrandFilter()
  const displayBrandName = brandFilter?.isSimulating
    ? (brandFilter.activeBrand?.name || primaryBrandName)
    : primaryBrandName
  const displayBrandDomain = brandFilter?.isSimulating
    ? (brandFilter.activeBrand?.domain || primaryBrandDomain)
    : primaryBrandDomain

  // Get the 8 most recent mentions
  const recentMentions = useMemo(() => {
    if (!data) return []
    
    return [...data]
      .sort((a, b) => new Date(b.executed_at).getTime() - new Date(a.executed_at).getTime())
      .slice(0, 8)
  }, [data])

  const header = (
    <CardHeader
      actions={
        <Button variant="secondary" onClick={() => goToTab(workspaceSlug, 'prompts')}>
          View All
        </Button>
      }
    >
      <CardTitle
        media={
          // eslint-disable-next-line @next/next/no-img-element
          <img src={getBrandFavicon(displayBrandName, displayBrandDomain)} alt="" className="size-4" />
        }
        info={
          <InfoTip
            title="Recent Mentions"
            note="Only answers that mention the brand appear here, so a quiet list means few mentions rather than few prompts run."
          >
            The latest answers that named this brand, newest first. Open one to read the full answer and see which sources it cited.
          </InfoTip>
        }
        title={`Recent ${displayBrandName || 'Brand'} mentions`}
      >
        Recent {displayBrandName || 'Brand'} mentions
      </CardTitle>
      <CardDescription>Latest prompts that mentioned your brand</CardDescription>
    </CardHeader>
  )

  if (!data || recentMentions.length === 0) {
    return (
      <Card className="flex h-full flex-col">
        {header}
        <EmptyState
          variant="section"
          icon={ChatBubbleLeftRightIcon}
          title="No mentions in this period"
          className="h-70"
        />
      </Card>
    )
  }

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      {header}
      <div className="flex flex-1 flex-col divide-y divide-border">
        {recentMentions.map((mention) => (
          <div
            key={mention.id}
            className="flex flex-1 cursor-pointer items-center px-4 py-3 transition-colors hover:bg-hover"
            onClick={() => { setSelectedMention(mention); setDrawerOpen(true) }}
          >
            <div className="flex w-full items-center gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Image
                  src={platformLogo(mention.model)}
                  alt={mention.model}
                  width={24}
                  height={24}
                  className="mt-0.5 shrink-0 rounded-md"
                  onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/provider-logos/default.svg' }}
                />
                <div className="min-w-0 flex-1">
                  {/* Never render an empty line: an untitled row reads as a broken widget.
                      title= gives the full prompt on hover, since it is clamped to one line. */}
                  <p
                    className={mention.prompt_text ? 'mb-1 line-clamp-1 text-sm font-medium text-foreground' : 'mb-1 line-clamp-1 text-sm text-muted-foreground italic'}
                    title={mention.prompt_text || undefined}
                  >
                    {mention.prompt_text || 'Prompt unavailable'}
                  </p>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span>{platformName(mention.model)}</span>
                    <span>•</span>
                    <span>{format(parseISO(mention.executed_at), 'MMM d, yyyy')}</span>
                    {mention.brand_rank && (
                      <>
                        <span>•</span>
                        <span>#{mention.brand_rank} position</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Detected brands, a fixed column on the right */}
              <div className="flex shrink-0 items-center gap-1">
                {mention.all_brands && mention.all_brands.length > 0 ? (
                  <>
                    {mention.all_brands.slice(0, 4).map((brand, idx) => (
                      <Tooltip key={idx}>
                        <TooltipTrigger asChild>
                          <Image src={getBrandFavicon(brand.name, brand.domain)} alt={brand.name} width={20} height={20} className="rounded-sm" unoptimized />
                        </TooltipTrigger>
                        <TooltipContent>{brand.name}</TooltipContent>
                      </Tooltip>
                    ))}
                    {mention.all_brands.length > 4 && (
                      <span className="text-xs font-medium text-muted-foreground">+{mention.all_brands.length - 4}</span>
                    )}
                  </>
                ) : (
                  <div className="w-20" />
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {selectedMention && (
        <RecentMentionDrawer mention={selectedMention} open={drawerOpen} primaryBrandName={primaryBrandName} onClose={() => setDrawerOpen(false)} />
      )}
    </Card>
  )
}
