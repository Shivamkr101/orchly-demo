'use client'
import { ArrowTopRightOnSquareIcon, ChevronDownIcon, ChevronRightIcon } from '@heroicons/react/24/outline'

import React, { useState, useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { citationSourceQuery, citationSourceResponsesQuery, SOURCE_RESPONSES_PER_PAGE as RPP, type SourceArgs, type SourceResponse } from './source-queries'
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { TrendCard } from '@/components/ui/charts/trend-card'
import { formatDate, type Grain } from '@/components/ui/charts/format'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import Image from 'next/image'
import { format, parseISO } from 'date-fns'
import { usePromptScope, responseDetailQuery } from '@/hooks/useAIVisibilityData'
import { ResponseDetailDrawer } from '../ResponseDetailDrawer'
import { getFaviconUrl, getBrandFavicon } from '@/lib/favicon'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { StatusMark } from '../drawer-parts'
import { useHoverIntent } from '../hover-intent'
import { Pager } from '@/components/ui/pager'
import { platformLogo, platformName } from '@/lib/platforms'
import { typeTone } from './citationCells'
import { useSampleMode } from '@/lib/edition/sample'
import { bucketShare } from '../share-buckets'

const fmtType = (t: string) => t.replace(/([A-Z])/g, ' $1').replace(/[_-]/g, ' ').trim().replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
const TypeTag = ({ v }: { v?: string }) => v ? <Badge tone={typeTone(v)}>{fmtType(v)}</Badge> : <span className="text-xs text-muted-foreground">-</span>

const ago = (s?: string | null) => {
  if (!s) return '-'
  const d = new Date(s.replace(' ', 'T')); if (isNaN(d.getTime())) return '-'
  const days = Math.floor((Date.now() - d.getTime()) / 86400000)
  if (days <= 0) return 'today'; if (days === 1) return '1 day ago'; if (days < 30) return `${days} days ago`
  const m = Math.floor(days / 30); return m === 1 ? '1 month ago' : `${m} months ago`
}

export function CitationSourceDrawer({ domain, url, workspaceId, topicId, dateRange, platform, scope, open, onOpenChange }: {
  domain: string | null; url?: string | null; workspaceId?: string; topicId?: string | null
  dateRange: { start_date: string; end_date: string }; platform?: string
  /** Prompt scope in place of the page's filters (opened from one prompt's drawer). */
  scope?: string
  open: boolean; onOpenChange: (open: boolean) => void
}) {
  const [tab, setTab] = useState<'pages' | 'responses' | 'platforms'>('pages')
  const [selectedResp, setSelectedResp] = useState<SourceResponse | null>(null)
  const [agg, setAgg] = useState<Grain>('daily')
  const [respPage, setRespPage] = useState(1)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set()) // prompt groups the reader folded; every group starts open
  const pageScope = usePromptScope(workspaceId)
  const promptScope = scope ?? pageScope
  const sampleMode = useSampleMode()

  const args: SourceArgs = { domain, url, workspaceId, topicId, dateRange, platform, scope: promptScope, sampleMode: sampleMode }
  const main = useQuery({ ...citationSourceQuery(args), enabled: open && citationSourceQuery(args).enabled !== false })
  const data = main.data ?? null
  const loading = main.isLoading
  const resp = useQuery({ ...citationSourceResponsesQuery(args, respPage), enabled: open && !!domain && (sampleMode || !!workspaceId) })
  const respData = resp.data ?? { responses: [], total: 0 }
  const respLoading = resp.isLoading

  // A new source (or new filters) opens on its first tab, page and grain.
  useEffect(() => {
    if (!open || !domain) return
    setTab(url ? 'responses' : 'pages'); setAgg('daily'); setRespPage(1)
  }, [open, domain, url, workspaceId, topicId, platform, promptScope, dateRange.start_date, dateRange.end_date])
  // Every prompt group starts expanded on each page of responses.
  useEffect(() => { setCollapsed(new Set()) }, [resp.data])

  const chartData = useMemo(() => bucketShare(data?.shareSeries || [], agg), [data, agg])

  const h = data?.header
  const linkHref = url || (domain ? `https://${domain}` : '#')
  // Resting on an answer starts loading it, so the click opens on data.
  const qc = useQueryClient()
  const hover = useHoverIntent()
  const warmResponse = (id: string) => { if (!sampleMode) void qc.prefetchQuery(responseDetailQuery(id)) }

  const emptyRow = (cols: number, title: string) => (
    <TableRow>
      <TableCell colSpan={cols}>
        <EmptyState variant="section" height="fit" art="document" title={title} />
      </TableCell>
    </TableRow>
  )

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="xl">
        <SheetHeader>
          <div className="flex items-start gap-3">
            {/* Site favicon: identifies the source at a glance, and matches how the same domain is
                rendered in the Sources table behind this drawer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={getFaviconUrl(domain || url || '', 64)}
              alt=""
              className="mt-0.5 size-7 shrink-0 rounded-md bg-background p-0.5 ring-1 ring-border"
              onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/default-favicon.svg' }}
            />
            <div className="min-w-0 flex-1">
              <SheetTitle className="line-clamp-2">{h?.title || url || domain}</SheetTitle>
              <a href={linkHref} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-xs text-muted-foreground hover:text-interactive">
                <span className="truncate">{url || domain}</span><ArrowTopRightOnSquareIcon className="size-3 shrink-0" />
              </a>
            </div>
          </div>
        </SheetHeader>

        <SheetBody className="space-y-5">
          {/* Metric row: equal columns with a hairline between each */}
          <div className="flex items-stretch divide-x divide-border">
            {[
              { label: 'Source Type', node: <TypeTag v={h?.isOwnDomain ? 'owned' : h?.sourceType} /> },
              { label: 'Content Type', node: <TypeTag v={h?.contentType} /> },
              { label: 'Citations', node: loading ? '-' : (h?.citations ?? 0) },
              { label: 'Citation Share', node: loading ? '-' : `${h?.citationShare ?? 0}%` },
              { label: 'Prompts', node: loading ? '-' : (h?.prompts ?? 0) },
              { label: 'First Seen', node: ago(h?.firstSeen) },
              { label: 'Last Seen', node: ago(h?.lastSeen) },
            ].map((m) => (
              <div key={m.label} className="min-w-0 flex-1 px-4 py-1 first:pl-0">
                <div className="mb-1 truncate text-xs text-muted-foreground">{m.label}</div>
                <div className="truncate text-sm font-medium text-foreground">{m.node}</div>
              </div>
            ))}
          </div>

          {/* This source's citation share over time */}
          {/* A set height: in the sheet's scroll body the card's height is otherwise indefinite, and the
              chart's responsive box resolved to 0px tall (an empty card, in live data as well as sample answers). */}
          <TrendCard
            className="h-85"
            title="Citation share over time"
            description="% of executions that cited this source"
            grain={{ value: agg, onChange: setAgg }}
            data={chartData}
            xFormat={(d) => formatDate(d, agg)}
            series={[{ key: 'share', label: 'Citation share' }]}
            yFormat="percent"
            loading={loading}
            empty="No data for this period"
          />

          <Tabs value={tab} onValueChange={(v) => setTab(v as 'pages' | 'responses' | 'platforms')}>
            <TabsList variant="secondary">
              <TabsTrigger value="pages" count={data?.pages ? data.pages.length : undefined}>Pages</TabsTrigger>
              <TabsTrigger value="responses" count={data?.responsesTotal ? data.responsesTotal : undefined}>Responses</TabsTrigger>
              <TabsTrigger value="platforms" count={data?.platforms ? data.platforms.length : undefined}>Platforms</TabsTrigger>
            </TabsList>
          </Tabs>

          {tab === 'pages' ? (
            loading ? <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div> : (
              <Table>
                <TableHeader><TableRow><TableHead>Page</TableHead><TableHead className="w-37.5">Content Type</TableHead><TableHead className="w-22.5 text-right">Used</TableHead></TableRow></TableHeader>
                <TableBody>
                  {(data?.pages || []).map((p, i) => (
                    <TableRow key={i}>
                      <TableCell><a href={p.url} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-2"><Image src={getFaviconUrl(domain || '')} alt="" width={16} height={16} className="shrink-0 rounded-sm" unoptimized /><span className="max-w-140 truncate text-xs text-foreground-secondary hover:text-interactive hover:underline">{p.title || p.url}</span></a></TableCell>
                      <TableCell><TypeTag v={p.contentType} /></TableCell>
                      <TableCell className="text-right text-xs text-foreground-secondary">{p.usedPct}%</TableCell>
                    </TableRow>
                  ))}
                  {(!data?.pages || data.pages.length === 0) && emptyRow(3, 'No pages yet')}
                </TableBody>
              </Table>
            )
          ) : tab === 'responses' ? (
            respLoading ? <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div> : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-40">Mentioned?</TableHead><TableHead className="w-27.5">Cited?</TableHead><TableHead>Mentions</TableHead><TableHead className="w-37.5">Platform</TableHead><TableHead className="w-25">Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(() => {
                      const counts = new Map<string, number>()
                      respData.responses.forEach((r) => counts.set(r.prompt_id, (counts.get(r.prompt_id) || 0) + 1))
                      const out: React.ReactNode[] = []
                      let lastPrompt = ''
                      respData.responses.forEach((r) => {
                        if (r.prompt_id !== lastPrompt) {
                          lastPrompt = r.prompt_id
                          const isCol = collapsed.has(r.prompt_id)
                          out.push(
                            <TableRow key={`p-${r.prompt_id}`} className="cursor-pointer" onClick={() => setCollapsed((p) => { const n = new Set(p); if (n.has(r.prompt_id)) n.delete(r.prompt_id); else n.add(r.prompt_id); return n })}>
                              <TableCell colSpan={5}>
                                <div className="flex items-center gap-2">
                                  {isCol ? <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" /> : <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />}
                                  <span className="flex-1 truncate text-sm font-medium text-foreground">{r.prompt_text || 'Prompt'}</span>
                                  <span className="shrink-0 text-xs text-muted-foreground">{counts.get(r.prompt_id)} on this page</span>
                                </div>
                              </TableCell>
                            </TableRow>,
                          )
                        }
                        if (collapsed.has(r.prompt_id)) return
                        const brands = r.detected_brands || []
                        out.push(
                          <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelectedResp(r)} {...hover(() => warmResponse(r.id))}>
                            <TableCell className="text-xs text-foreground-secondary"><StatusMark ok={!!r.brand_mentioned}>{r.brand_mentioned ? 'Mentioned' : 'Not Mentioned'}</StatusMark></TableCell>
                            <TableCell className="text-xs text-foreground-secondary">{r.brand_cited ? <StatusMark ok>Cited</StatusMark> : <span className="text-muted-foreground">-</span>}</TableCell>
                            <TableCell>
                              <div className="flex items-center -space-x-1.5">
                                {brands.slice(0, 5).map((b, i) => (
                                  /* getBrandFavicon, not getFaviconUrl: detected brands often carry an
                                     empty brand_domain, and getBrandFavicon falls back to a known-brand
                                     map, then to <name>.com. */
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    key={i}
                                    src={getBrandFavicon(b.brand_name, b.brand_domain)}
                                    alt={b.brand_name || ''}
                                    title={b.brand_name || ''}
                                    className="size-5 cursor-default rounded-full bg-background p-0.5 ring-1 ring-border"
                                    onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/default-favicon.svg' }}
                                  />
                                ))}
                                {brands.length > 5 && <span className="ml-1.5 text-xs text-muted-foreground">+{brands.length - 5}</span>}
                              </div>
                            </TableCell>
                            <TableCell><div className="flex items-center gap-1.5 text-xs text-foreground-secondary"><Image src={platformLogo(r.model ?? '')} alt="" width={16} height={16} className="rounded-sm" />{platformName(r.model ?? '')}</div></TableCell>
                            <TableCell className="text-xs text-muted-foreground">{r.executed_at ? format(parseISO((r.executed_at || '').replace(' ', 'T')), 'MMM dd') : '-'}</TableCell>
                          </TableRow>,
                        )
                      })
                      if (respData.responses.length === 0) out.push(<TableRow key="empty"><TableCell colSpan={5}><EmptyState variant="section" height="fit" art="chat" title="No answers yet" /></TableCell></TableRow>)
                      return out
                    })()}
                  </TableBody>
                </Table>
                <Pager page={respPage} pageSize={RPP} total={respData.total} onPage={setRespPage} noun="responses" className="mt-4" />
              </>
            )
          ) : (
            loading ? <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div> : (
              <Table>
                <TableHeader><TableRow><TableHead>Platform</TableHead><TableHead className="w-30 text-right">Citations</TableHead></TableRow></TableHeader>
                <TableBody>
                  {(data?.platforms || []).map((p) => (
                    <TableRow key={p.platform}><TableCell><div className="flex items-center gap-2 text-sm text-foreground"><Image src={platformLogo(p.platform)} alt="" width={18} height={18} className="rounded-sm" />{platformName(p.platform)}</div></TableCell><TableCell className="text-right text-xs text-foreground-secondary">{p.count}</TableCell></TableRow>
                  ))}
                  {(!data?.platforms || data.platforms.length === 0) && emptyRow(2, 'No platforms yet')}
                </TableBody>
              </Table>
            )
          )}
        </SheetBody>
      </SheetContent>

      <ResponseDetailDrawer response={selectedResp} open={!!selectedResp} onClose={() => setSelectedResp(null)} />
    </Sheet>
  )
}
