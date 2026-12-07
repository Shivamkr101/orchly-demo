'use client'

import * as React from 'react'
import dynamic from 'next/dynamic'
import { DocumentTextIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { SegmentedControl } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import type { PageDetail } from '@/lib/pages/detail'
import { ago, n0 } from './format'
import { pageDrawerContentSlot } from './slots'

// The markdown renderer is only needed once someone opens the Content tab.
const Markdown = dynamic(() => import('@/components/ui/markdown').then((m) => m.Markdown), { loading: () => <Skeleton className="h-40 w-full" /> })

/** What the page says: the sections paid features add (its audit), then its text as Orchly read it. */
export function ContentTab({ data, slug }: { data: PageDetail; slug: string }) {
  const [full, setFull] = React.useState(false)
  const [textMode, setTextMode] = React.useState<'rendered' | 'markdown'>('rendered')
  const added = pageDrawerContentSlot.filled()
  return (
    <>
      <pageDrawerContentSlot.Render data={data} slug={slug} />

      {data.content ? (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <h3 className="heading-group">Page text <span className="text-muted-foreground">{n0(data.content.wordCount)} words, read {ago(data.content.lastCrawledAt)}</span></h3>
            <SegmentedControl<'rendered' | 'markdown'>
              size="sm"
              value={textMode}
              onChange={setTextMode}
              options={[{ value: 'rendered', label: 'Rendered' }, { value: 'markdown', label: 'Markdown' }]}
            />
          </div>
          <div className={cn('rounded-lg border border-border p-4', !full && 'max-h-96 overflow-hidden')}>
            {textMode === 'rendered' ? (
              <div className="prose prose-sm max-w-none">
                <Markdown>{data.content.markdown}</Markdown>
              </div>
            ) : (
              <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground-secondary">{data.content.markdown}</pre>
            )}
          </div>
          {data.content.markdown.length > 1500 && <Button variant="ghost" size="sm" className="self-start" onClick={() => setFull(!full)}>{full ? 'Show less' : 'Show all'}</Button>}
        </section>
      ) : !added && (
        <EmptyState variant="section" icon={DocumentTextIcon} title="No page text yet" description="Orchly has not read this page's text yet." />
      )}
    </>
  )
}
