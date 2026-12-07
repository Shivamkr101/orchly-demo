'use client'
import { useQuery, queryOptions } from '@tanstack/react-query'
import { Markdown } from '@/components/ui/markdown'
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { buildBrandColorMap, createMarkdownBrandComponents } from '@/lib/ai-visibility/brand-highlighter'
import { getFaviconUrl } from '@/lib/favicon'
import { AttrRow, LinkRow, SidePanel, StatusMark } from '../drawer-parts'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { bareHost } from '@/lib/url'

interface MentionedBrand { brand_id: string; name: string; domain: string | null; kind: string | null; is_primary: boolean; ref_source: string }
interface OutboundLink { url: string; domain: string; anchor: string | null; brand: { brand_id: string; name: string; kind: string } | null }
interface PageData {
  scanned: boolean
  page?: { url: string; domain: string; title: string | null; author: string | null; published_at: string | null; word_count: number | null; scrape_status: string; scrape_method: string | null; scraped_at: string | null }
  markdown?: string
  mentionedBrands?: MentionedBrand[]
  outboundLinks?: OutboundLink[]
}

const fmtDate = (s?: string | null) => { if (!s) return null; const d = new Date(s); return isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) }

/** A cited page's stored content: its markdown, the brands it names and where it links. */
function citationPageQuery(url: string | null, workspaceId: string | undefined, sampleMode: boolean, open = true) {
  return queryOptions({
    queryKey: ['citations-page', workspaceId ?? null, url, sampleMode],
    queryFn: async ({ signal }): Promise<PageData> => {
      if (sampleMode) return sample<PageData>('ai-visibility.citationPage', url!)
      try {
        const r = await fetch(`/api/ai-visibility/citations/page?workspace_id=${workspaceId}&url=${encodeURIComponent(url!)}`, { signal })
        return await r.json()
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') throw e
        return { scanned: false }
      }
    },
    enabled: open && !!url && (sampleMode || !!workspaceId),
    staleTime: 30 * 60 * 1000,
  })
}

export function CitationPageDrawer({
  url, workspaceId, open, onOpenChange,
}: {
  url: string | null
  workspaceId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const sampleMode = useSampleMode()
  const q = useQuery(citationPageQuery(url, workspaceId, sampleMode, open))
  const data: PageData | null = q.data ?? null
  const loading = q.isLoading

  const page = data?.page
  const domain = page?.domain || bareHost(url) || url || ''
  const brands = data?.mentionedBrands ?? []
  const links = data?.outboundLinks ?? []
  const ownMentioned = brands.some((b) => b.is_primary)

  const colorMap = buildBrandColorMap(brands, 'name')
  const mdComponents = createMarkdownBrandComponents(brands, colorMap, 'name')

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="xl">
        <SheetHeader>
          <SheetTitle className="line-clamp-2">{page?.title || domain}</SheetTitle>
        </SheetHeader>
        <SheetBody>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
            <div className="space-y-6">
              <div className="space-y-4 border-b border-border pb-6">
                <AttrRow label="Source:">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={getFaviconUrl(domain)} alt="" width={16} height={16} className="shrink-0 rounded-sm" />
                  <a href={page?.url || url || '#'} target="_blank" rel="noopener noreferrer" className="truncate hover:underline">{domain}</a>
                  {fmtDate(page?.scraped_at) && (<><span className="text-muted-foreground">•</span><span className="shrink-0">Scraped {fmtDate(page?.scraped_at)}</span></>)}
                </AttrRow>
                <AttrRow label="Your Brand Mention:">
                  <StatusMark ok={ownMentioned}>{ownMentioned ? 'Mentioned in this article' : 'Not mentioned'}</StatusMark>
                </AttrRow>
                {page?.author && <AttrRow label="Author:">{page.author}</AttrRow>}
                {fmtDate(page?.published_at) && <AttrRow label="Published:">{fmtDate(page?.published_at)}</AttrRow>}
                {page?.word_count ? <AttrRow label="Words:">{page.word_count.toLocaleString()}</AttrRow> : null}
                {brands.length > 0 && (
                  <AttrRow label="Brands Mentioned:">
                    {brands.map((b) => (
                      <Badge key={b.brand_id} size="lg" tone={b.is_primary ? 'cyan' : 'gray'}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={getFaviconUrl(b.domain)} alt="" width={14} height={14} className="rounded-sm" />
                        {b.name}
                      </Badge>
                    ))}
                  </AttrRow>
                )}
              </div>

              <div className="prose prose-sm max-w-none">
                {loading ? (
                  <div className="space-y-2.5">
                    <Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" />
                    <Skeleton className="mt-4 h-4 w-full" /><Skeleton className="h-4 w-2/3" />
                  </div>
                ) : !data?.scanned ? (
                  <EmptyState
                    variant="section"
                    height="fit"
                    art="search"
                    title="Not scanned yet"
                  />
                ) : data?.markdown ? (
                  <Markdown rawHtml components={mdComponents}>
                    {data.markdown}
                  </Markdown>
                ) : (
                  <EmptyState
                    variant="section"
                    height="fit"
                    art="document"
                    title="No readable content"
                  />
                )}
              </div>
            </div>

            <SidePanel title="Outbound links" description="External links found in this article, in order of appearance">
              {loading ? (
                <div className="space-y-3"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div>
              ) : links.length > 0 ? (
                <div className="space-y-0.5">
                  {links.map((l, idx) => (
                    <LinkRow
                      key={idx}
                      domain={l.domain}
                      href={l.url}
                      label={l.anchor || l.url}
                      index={idx + 1}
                      tag={l.brand && <Badge tone="purple" size="sm">{l.brand.kind === 'own' ? 'You' : 'Competitor'}</Badge>}
                    />
                  ))}
                </div>
              ) : (
                <EmptyState
                  variant="section"
                  height="fit"
                  art="link"
                  title="No outbound links"
                />
              )}
            </SidePanel>
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
