'use client'
import { useQuery } from '@tanstack/react-query'
import { responseDetailQuery } from '@/hooks/useAIVisibilityData'
import { Markdown } from '@/components/ui/markdown'
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { AttrRow, LinkRow, SidePanel, StatusMark } from './drawer-parts'
import { platformLogo, platformName } from '@/lib/platforms'
import { SentimentBadge } from '@/components/ui/sentiment-badge'
import { MarkdownVideoLink } from '@/components/ui/markdown-video-link'
import { buildBrandColorMap, createMarkdownBrandComponents } from '@/lib/ai-visibility/brand-highlighter'
import { getFaviconUrl } from '@/lib/favicon'
import { format, parseISO } from 'date-fns'
import Image from 'next/image'
import { useSampleMode } from '@/lib/edition/sample'

/**
 * Mark the first occurrence of `quote` in a markdown body. The quote was matched with markdown and
 * case ignored, so it is searched the same way here: exact first, then by its opening words.
 */
function highlightQuote(body: string, quote?: string): string {
  const q = (quote ?? '').replace(/^[.…\s"']+|[.…\s"']+$/g, '').trim()
  if (!body || q.length < 6) return body
  const at = body.toLowerCase().indexOf(q.toLowerCase())
  if (at >= 0) return `${body.slice(0, at)}<mark>${body.slice(at, at + q.length)}</mark>${body.slice(at + q.length)}`
  // Markdown between words (**, links) breaks an exact match: find the opening words, mark to the sentence end.
  const head = q.split(/\s+/).slice(0, 5).join(' ').toLowerCase()
  const plain = body.toLowerCase()
  const h = plain.indexOf(head)
  if (h < 0) return body
  const end = plain.slice(h).search(/[.!?\n]/)
  const stop = end < 0 ? body.length : h + end + 1
  return `${body.slice(0, h)}<mark>${body.slice(h, stop)}</mark>${body.slice(stop)}`
}

/** Plain text as markdown that keeps its single line breaks (two trailing spaces is a hard break). */
function keepLineBreaks(text: string) {
  return text.replace(/\r\n/g, '\n').replace(/([^\n])\n(?!\n)/g, '$1  \n')
}

// Line widths for the answer placeholder: uneven like real paragraphs, a short last line each.
const ANSWER_LINES = [[100, 96, 98, 62], [94, 100, 88, 97, 40], [99, 91, 70]]

/** The answer's shape while it loads: three paragraphs of text lines. */
function AnswerSkeleton() {
  return (
    <div className="space-y-5 pt-1" aria-busy="true" aria-label="Loading response">
      {ANSWER_LINES.map((para, i) => (
        <div key={i} className="space-y-2.5">
          {para.map((w, j) => <Skeleton key={j} className="h-3.5" style={{ width: `${w}%`, animationDelay: `${(i * 4 + j) * 60}ms` }} />)}
        </div>
      ))}
    </div>
  )
}

/** Citation rows while the answer loads: favicon, domain, link. */
function CitationsSkeleton() {
  return (
    <div className="space-y-3 pt-1">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-start gap-2.5 p-2">
          <Skeleton shape="circle" className="size-4.5 shrink-0" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** A brand an answer names: tracked rows say brand_name, perception and Shopping rows say name. */
export interface AnswerBrand {
  brand_name?: string | null
  name?: string | null
  brand_domain?: string | null
  domain?: string | null
  is_primary_brand?: boolean | null
  rank?: number | null
}

export interface AnswerCitation { url?: string | null; domain: string }

/** What the opener already knows about an answer; anything missing comes from the fetched detail. */
export interface AnswerSummary {
  id: string
  /** The answer carries its own text and citations; nothing is stored to fetch. */
  inline?: boolean
  prompt_text?: string | null
  model?: string | null
  executed_at?: string | null
  response_text?: string | null
  brand_mentioned?: boolean | null
  brand_rank?: number | null
  sentiment_score?: number | null
  detected_brands?: AnswerBrand[] | null
  brands_mentioned?: AnswerBrand[] | null
  citations?: AnswerCitation[] | null
}

export interface AnswerDetail extends Omit<AnswerSummary, 'id'> {
  markdown_response?: string | null
  visibility_score?: number | null
  rank_position?: number | null
}

/**
 * Shared response viewer: the same renderer used by the prompt drawer's Responses tab. Pass a response
 * object (id + metadata + optionally detected_brands/citations); the body + any missing citations are
 * fetched by id. Reused by the citation source drawer so responses look identical everywhere.
 *
 * `source="perception"` reads a weekly perception answer instead of a tracked one (needs
 * `workspaceId`); `highlight` marks the quoted passage the drawer was opened from.
 */
export function ResponseDetailDrawer({ response, open, onClose, primaryBrandName, primaryBrandDomain, source = 'tracked', workspaceId, highlight }: {
  response: AnswerSummary | null
  open: boolean
  onClose: () => void
  primaryBrandName?: string
  primaryBrandDomain?: string
  source?: 'tracked' | 'perception'
  workspaceId?: string
  highlight?: string
}) {
  const sampleMode = useSampleMode()
  const q = useQuery({
    ...responseDetailQuery(response?.id, source, workspaceId),
    enabled: open && !!response?.id && !response?.inline && !sampleMode,
  })
  const detail: AnswerDetail | null = q.data ?? null
  /*
   * The engine's markdown first: it keeps the headings, lists and line breaks. Plain text (older
   * answers, and engines that send none) keeps its single line breaks, which markdown would
   * otherwise fold into one paragraph.
   */
  const body: string = detail
    ? (detail.markdown_response?.trim() ? detail.markdown_response : keepLineBreaks(detail.response_text || ''))
    : ''
  const loading = q.isLoading

  if (!response) return null

  const brands = response.detected_brands || detail?.detected_brands || response.brands_mentioned || []
  const citations = response.citations || detail?.citations || []
  const ownName = (primaryBrandName || '').toLowerCase()
  // Whether the answer named the brand: from the caller, else the fetched detail (tracked answers
  // carry visibility_score, perception answers brand_mentioned). Unknown: the row is not shown.
  const mentionKnown = response.brand_mentioned != null || detail?.brand_mentioned != null || detail?.visibility_score != null
  const mentioned: boolean = response.brand_mentioned ?? detail?.brand_mentioned ?? (detail ? (detail.visibility_score ?? 0) > 0 : false)
  const primaryRank = response.brand_rank ?? detail?.brand_rank ?? detail?.rank_position ?? brands.find((b) => b.is_primary_brand ||
    (ownName && (b.brand_name || b.name || '').toLowerCase() === ownName) ||
    (primaryBrandDomain && (b.brand_domain || b.domain || '').toLowerCase() === primaryBrandDomain.toLowerCase()))?.rank

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <SheetContent size="xl">
        <SheetHeader>
          <SheetTitle className="line-clamp-2">{response.prompt_text || detail?.prompt_text || 'Response'}</SheetTitle>
        </SheetHeader>
        <SheetBody>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
            <div>
              <div className="mb-6 space-y-3 border-b border-border pb-6">
                <AttrRow label="Attribute:">
                  <Image src={platformLogo(response.model || detail?.model || '')} alt="" width={16} height={16} className="rounded-sm" />
                  <span>{platformName(response.model || detail?.model || '')}</span>
                  <span className="text-muted-foreground">·</span>
                  <span>{(response.executed_at || detail?.executed_at) ? format(parseISO(String(response.executed_at || detail?.executed_at).replace(' ', 'T')), 'MMM dd, yyyy') : ''}</span>
                </AttrRow>
                {mentionKnown && (
                  <AttrRow label="Your Brand:">
                    <StatusMark ok={mentioned}>
                      {mentioned ? (primaryRank ? `Mentioned at #${primaryRank}` : 'Mentioned') : 'Not mentioned'}
                    </StatusMark>
                  </AttrRow>
                )}
                {(response.sentiment_score != null || detail?.sentiment_score != null) && (
                  <AttrRow label="Sentiment:">
                    <SentimentBadge sentiment={response.sentiment_score ?? detail?.sentiment_score ?? null} />
                  </AttrRow>
                )}
                {brands.length > 0 && (
                  <AttrRow label="Brands:">
                    {brands.map((brand, idx) => {
                      const domain = brand.brand_domain || brand.domain || `${(brand.brand_name || brand.name || '').toLowerCase().replace(/\s+/g, '')}.com`
                      const brandName = brand.brand_name || brand.name
                      const isPrimary = !!brand.is_primary_brand || (ownName && brandName?.toLowerCase() === ownName)
                      return (
                        <Badge key={idx} size="lg" tone={isPrimary ? 'cyan' : 'gray'}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={getFaviconUrl(domain)} alt="" width={14} height={14} className="rounded-sm" />{brandName}
                        </Badge>
                      )
                    })}
                  </AttrRow>
                )}
              </div>
              <div className="flex items-start gap-3">
                <Image src={platformLogo(response.model || detail?.model || '')} alt="" width={28} height={28} className="mt-1 shrink-0 rounded-lg" />
                <div className="prose prose-sm max-w-none flex-1 [&_mark]:tone-yellow [&_mark]:rounded-sm [&_mark]:bg-tone [&_mark]:px-0.5 [&_mark]:text-foreground">
                  {(() => {
                    const colorMap = buildBrandColorMap(brands, 'brand_name')
                    const mdComponents = createMarkdownBrandComponents(brands, colorMap, 'brand_name', MarkdownVideoLink)
                    if (loading) return <AnswerSkeleton />
                    return <Markdown rawHtml components={mdComponents}>{highlightQuote(body || keepLineBreaks(response.response_text || '') || 'No response available', highlight)}</Markdown>
                  })()}
                </div>
              </div>
            </div>
            <SidePanel title="Citations" description="Sources cited in the response">
              {loading && citations.length === 0 ? <CitationsSkeleton /> : citations.length > 0 ? (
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
      </SheetContent>
    </Sheet>
  )
}
