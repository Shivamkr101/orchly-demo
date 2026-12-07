'use client'

import { useQuery } from '@tanstack/react-query'
import Image from 'next/image'
import { format, parseISO } from 'date-fns'
import { Markdown } from '@/components/ui/markdown'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/empty-state'
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { SentimentBadge } from '@/components/ui/sentiment-badge'
import { buildBrandColorMap, createMarkdownBrandComponents } from '@/lib/ai-visibility/brand-highlighter'
import { getBrandFavicon } from '@/lib/favicon'
import { platformLogo, platformName } from '@/lib/platforms'
import { responseDetailQuery } from '@/hooks/useAIVisibilityData'
import { AttrRow, LinkRow, SidePanel, StatusMark } from './drawer-parts'

interface Brand {
  name: string
  domain: string | null
  rank: number | null
}

export interface BrandMention {
  id: string
  execution_id: string
  prompt_id: string
  prompt_text: string
  model: string
  executed_at: string
  response_text: string
  /** The analytics payload ships only a preview; the full body is fetched when opened. */
  response_truncated?: boolean
  brand_name: string
  brand_rank: number | null
  sentiment_score: number | null
  all_brands: Brand[]
  citations?: Array<{ domain: string; url: string }>
}

const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`)

/**
 * One recent mention, read in full. Its own module so the markdown renderer loads only when a
 * mention is opened, not with the Overview.
 */
export function RecentMentionDrawer({ mention, open, primaryBrandName, onClose }: {
  mention: BrandMention
  open: boolean
  primaryBrandName?: string
  onClose: () => void
}) {
  // The feed payload carries a preview of each response; the full body arrives on open.
  // Until it does, the preview renders, so the drawer never blanks.
  const full = useQuery({ ...responseDetailQuery(mention.execution_id), enabled: open && !!mention.response_truncated })
  const fullResponseText: string | null = mention.response_truncated ? full.data?.response_text ?? null : null

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <SheetContent size="xl">
        {mention && (() => {
          const brands = mention.all_brands || []
          const citations = mention.citations || []
          const needle = primaryBrandName?.toLowerCase()
          const brandCited = !!needle && citations.some((c) =>
            c.domain?.toLowerCase().includes(needle) || c.url?.toLowerCase().includes(needle)
          )
          const colorMap = buildBrandColorMap(brands, 'name')
          const mdComponents = createMarkdownBrandComponents(brands, colorMap, 'name')

          return (
            <>
              <SheetHeader>
                <SheetTitle className="line-clamp-2">{mention.prompt_text}</SheetTitle>
              </SheetHeader>
              <SheetBody>
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
                  <div className="space-y-6">
                    <div className="space-y-4 border-b border-border pb-6">
                      <AttrRow label="Attribute:">
                        <Image src={platformLogo(mention.model)} alt={mention.model} width={16} height={16} className="rounded-sm" />
                        <span>{platformName(mention.model)}</span>
                        <span className="text-muted-foreground">•</span>
                        <span>{format(parseISO(mention.executed_at), 'MMM dd, yyyy')}</span>
                      </AttrRow>
                      <AttrRow label="Your Brand Visibility:">
                        <StatusMark ok={!!mention.brand_rank}>
                          {mention.brand_rank ? `${primaryBrandName} mentioned at position ${ordinal(mention.brand_rank)}` : 'Not mentioned'}
                        </StatusMark>
                      </AttrRow>
                      <AttrRow label="Your Brand Citation:">
                        <StatusMark ok={brandCited}>{brandCited ? 'Yes' : 'No'}</StatusMark>
                      </AttrRow>
                      <AttrRow label="Sentiment:">
                        {mention.brand_rank && mention.sentiment_score !== null
                          ? <SentimentBadge sentiment={mention.sentiment_score} />
                          : <span className="text-muted-foreground">-</span>}
                      </AttrRow>
                      {brands.length > 0 && (
                        <AttrRow label="Detected Brands:">
                          {brands.map((brand, idx) => (
                            <Badge key={idx} size="lg" tone={brand.name?.toLowerCase() === primaryBrandName?.toLowerCase() ? 'cyan' : 'gray'}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={getBrandFavicon(brand.name, brand.domain)}
                                alt={brand.name}
                                width={14}
                                height={14}
                                className="rounded-sm"
                                onError={(e) => { e.currentTarget.src = '/provider-logos/default.svg' }}
                              />
                              {brand.name}
                            </Badge>
                          ))}
                        </AttrRow>
                      )}
                    </div>

                    <div className="flex items-start gap-3">
                      <Image src={platformLogo(mention.model)} alt={mention.model} width={32} height={32} className="mt-1 shrink-0 rounded-lg" />
                      <div className="prose prose-sm max-w-none flex-1 py-2">
                        <Markdown rawHtml components={mdComponents}>
                          {fullResponseText ?? (mention.response_text || 'No response available')}
                        </Markdown>
                      </div>
                    </div>
                  </div>

                  <SidePanel title="Citations" description="Citations found in the response (if available) in order of appearance">
                    {citations.length > 0 ? (
                      <div className="space-y-0.5">
                        {citations.map((citation, idx) => (
                          <LinkRow key={idx} domain={citation.domain} href={citation.url} index={idx + 1} />
                        ))}
                      </div>
                    ) : (
                      <EmptyState
                        variant="section"
                        height="fit"
                        art="link"
                        title="No citations in this answer"
                      />
                    )}
                  </SidePanel>
                </div>
              </SheetBody>
            </>
          )
        })()}
      </SheetContent>
    </Sheet>
  )
}
