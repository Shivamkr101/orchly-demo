'use client'
import { ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline'
import React from 'react'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { cn } from '@/lib/utils'
import { seriesColor } from '@/components/ui/charts'
import { type PageRow } from './indexingQueries'
import { relDays } from '../shared/chartWidgets'

// GSC coverage states: display label + chart colour. Curated for the common states; any other
// state falls back to its raw string and a rotating palette colour.
const KNOWN_STATES: Record<string, { label: string; color: string; info: string }> = {
  'Submitted and indexed': { label: 'Submitted and indexed', color: 'var(--tone-green-solid)', info: 'In your sitemap and in Google’s index, so the page can appear in search results. This is the number you want rising.' },
  'Crawled - currently not indexed': { label: 'Crawled – not indexed', color: 'var(--tone-amber-solid)', info: 'Google fetched the page but chose not to index it. Usually a quality call: thin, near-duplicate or low-demand content.' },
  'Discovered - currently not indexed': { label: 'Discovered – not indexed', color: 'var(--tone-red-solid)', info: 'Google knows the URL exists but has not crawled it yet, often because of crawl budget or a slow server.' },
  'URL is unknown to Google': { label: 'Unknown to Google', color: 'var(--tone-blue-solid)', info: 'Google has no record of this URL at all. Link to it internally and make sure it is in a submitted sitemap.' },
  'Page with redirect': { label: 'Page with redirect', color: 'var(--tone-purple-solid)', info: 'The URL redirects elsewhere, so Google indexes the destination instead. Normal for moved pages.' },
  'Duplicate, Google chose different canonical than user': { label: 'Duplicate (different canonical)', color: 'var(--tone-pink-solid)', info: 'Google decided another URL is the canonical version, overriding the one the page declares. Check the canonical tag and internal links.' },
  'Duplicate without user-selected canonical': { label: 'Duplicate (no canonical)', color: 'var(--tone-magenta-solid)', info: 'Google sees this page as a duplicate and the page declares no canonical, so Google picked one for you.' },
  'Alternate page with proper canonical tag': { label: 'Alternate w/ canonical', color: 'var(--tone-cyan-solid)', info: 'A variant that correctly points at its canonical page. Expected, and not a problem to fix.' },
  'Alternative page with proper canonical tag': { label: 'Alternate w/ canonical', color: 'var(--tone-cyan-solid)', info: 'A variant that correctly points at its canonical page. Expected, and not a problem to fix.' },
  'Not found (404)': { label: 'Not found (404)', color: 'var(--tone-orange-solid)', info: 'The URL returns 404. Fine if the page is genuinely gone; a problem if it is still linked to or was ranking.' },
  'Excluded by ‘noindex’ tag': { label: "Excluded by 'noindex'", color: 'var(--tone-lime-solid)', info: 'The page tells Google not to index it. Intentional for thank-you or admin pages, a mistake anywhere else.' },
  'Blocked by robots.txt': { label: 'Blocked by robots.txt', color: 'var(--tone-purple-fg)', info: 'Your robots.txt stops Google crawling this URL, so it cannot be indexed on its content.' },
  'Blocked due to other 4xx issue': { label: 'Blocked (4xx)', color: 'var(--tone-yellow-solid)', info: 'The server answered with a 4xx other than 404, such as 401 or 403, so Google could not read the page.' },
  'Redirect error': { label: 'Redirect error', color: 'var(--tone-red-fg)', info: 'The redirect chain is broken: too long, a loop, or an empty target. Google gives up and indexes nothing.' },
  'Soft 404': { label: 'Soft 404', color: 'var(--tone-orange-fg)', info: 'The page returns 200 but looks empty or like an error to Google, so it is treated as missing.' },
  'Server error (5xx)': { label: 'Server error (5xx)', color: 'var(--tone-magenta-fg)', info: 'Your server errored when Google asked for the page. Recurring 5xx costs crawl budget across the whole site.' },
}
const FALLBACK_INFO = 'A coverage state Google reported for pages on this site. The count is how many of your inspected pages are in it right now.'
export const metaFor = (key: string, idx = 0): { label: string; color: string; info: string } =>
  KNOWN_STATES[key] ?? { label: key, color: seriesColor(idx), info: FALLBACK_INFO }
export const MAX_CARDS = 5
// "Indexed" states: up is good (green); for every not-indexed reason, up is bad (red).
export const isIndexedState = (s: string) => { const c = (s ?? '').toLowerCase(); return c.includes('indexed') && !c.includes('not indexed') }

// Google reports the URL it picked as canonical vs the one the page declares; a mismatch is a common
// "why isn't my page indexed" cause worth flagging.
const normUrl = (u: string | null) => (u ?? '').replace(/\/+$/, '').toLowerCase()
export const canonMismatch = (r: PageRow) => !!r.google_canonical && !!r.user_canonical && normUrl(r.google_canonical) !== normUrl(r.user_canonical)
// GSC enum to words: "BLOCKED_BY_META_TAG" reads "Blocked by meta tag".
const humanize = (s: string | null) => !s ? '–' : s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())
const verdictTone = (v: string | null): BadgeTone => v === 'PASS' ? 'green' : v === 'FAIL' ? 'red' : 'gray'

/** Structured-data types Google recognised; green when the markup passed validation. */
export function RichResults({ types, pass, className }: { types: string[]; pass: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex flex-wrap gap-1', className)}>
      {types.map((t) => <Badge key={t} tone={pass ? 'green' : 'gray'}>{t}</Badge>)}
    </span>
  )
}

/** A coverage state as its chart colour and its words. */
export function StateDot({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />
      {children}
    </span>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-border last:border-0">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 break-all text-right text-xs text-foreground">{children}</span>
    </div>
  )
}

/** Per-URL inspection details: everything the URL Inspection API returned for one page. */
export function InspectionDetailSheet({ detail, onClose, colorOf }: { detail: PageRow | null; onClose: () => void; colorOf: (state: string) => string }) {
  return (
  <Sheet open={!!detail} onOpenChange={(o) => !o && onClose()}>
    <SheetContent size="sm">
      {detail && (
        <>
          <SheetHeader>
            <SheetTitle className="break-all">
              {detail.page_url.replace(/^https?:\/\/[^/]+/, '') || detail.page_url}
            </SheetTitle>
            {detail.page_title && <SheetDescription>{detail.page_title}</SheetDescription>}
          </SheetHeader>

          <SheetBody>
            <Field label="Status">
              <StateDot color={colorOf(detail.coverage_state ?? '')}>{detail.coverage_state ?? '–'}</StateDot>
            </Field>
            <Field label="Verdict">
              <Badge tone={verdictTone(detail.verdict)}>{humanize(detail.verdict)}</Badge>
            </Field>
            <Field label="Indexing">{humanize(detail.indexing_status)}</Field>
            <Field label="Robots.txt">{humanize(detail.robots_state)}</Field>
            <Field label="Page fetch">{humanize(detail.page_fetch_state)}</Field>
            <Field label="Crawled as">{humanize(detail.crawled_as)}</Field>
            <Field label="Mobile friendly">{detail.is_mobile_friendly == null ? '–' : detail.is_mobile_friendly ? 'Yes' : 'No'}</Field>
            <Field label="User-declared canonical">{detail.user_canonical ? detail.user_canonical.replace(/^https?:\/\/[^/]+/, '') || detail.user_canonical : '–'}</Field>
            <Field label="Google-selected canonical">
              <span className={cn(canonMismatch(detail) && 'tone-amber text-tone-fg')}>
                {detail.google_canonical ? detail.google_canonical.replace(/^https?:\/\/[^/]+/, '') || detail.google_canonical : '–'}
              </span>
            </Field>
            {canonMismatch(detail) && (
              <Alert tone="warning" className="my-2">
                <AlertDescription>
                  Google chose a different canonical than this page declares, a common reason a page is not indexed.
                </AlertDescription>
              </Alert>
            )}
            <Field label="Rich results">
              {(detail.rich_result_types ?? []).length
                ? <RichResults types={detail.rich_result_types ?? []} pass={detail.rich_results_verdict === 'PASS'} className="justify-end" />
                : '–'}
            </Field>
            <Field label="In sitemap">
              {detail.sitemaps == null ? '–'
                : detail.sitemaps.length === 0 ? <span className="tone-amber text-tone-fg">Not in any sitemap</span>
                : <span className="inline-flex flex-col items-end gap-0.5">{detail.sitemaps.map((s) => <span key={s} className="break-all">{s.replace(/^https?:\/\/[^/]+/, '') || s}</span>)}</span>}
            </Field>
            <Field label="Referring URLs">
              {detail.referring_urls == null ? '–'
                : detail.referring_urls.length === 0 ? <span className="tone-amber text-tone-fg">None found (orphan page)</span>
                : (
                  <span className="inline-flex flex-col items-end gap-0.5">
                    <span className="text-muted-foreground">{detail.referring_urls.length} link{detail.referring_urls.length !== 1 ? 's' : ''}</span>
                    {detail.referring_urls.slice(0, 5).map((u) => <span key={u} className="break-all">{u.replace(/^https?:\/\/[^/]+/, '') || u}</span>)}
                    {detail.referring_urls.length > 5 && <span className="text-muted-foreground">+{detail.referring_urls.length - 5} more</span>}
                  </span>
                )}
            </Field>
            <Field label="Last crawl">{relDays(detail.last_crawled_at)}</Field>
            <Field label="Last inspection">{relDays(detail.last_inspected_at)}</Field>
          </SheetBody>

          <SheetFooter className="flex-col items-stretch">
            {detail.inspection_result_link && (
              <Button asChild variant="secondary">
                <a href={detail.inspection_result_link} target="_blank" rel="noreferrer">Open in Search Console <ArrowTopRightOnSquareIcon /></a>
              </Button>
            )}
            <Button asChild variant="ghost">
              <a href={detail.page_url} target="_blank" rel="noreferrer">View live page <ArrowTopRightOnSquareIcon /></a>
            </Button>
          </SheetFooter>
        </>
      )}
    </SheetContent>
  </Sheet>
  )
}
