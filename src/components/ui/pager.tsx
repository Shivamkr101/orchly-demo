'use client'
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import { cn } from '@/lib/utils'

/*
 * Previous and next for anything paged: "1-10 of 42" in a bordered group with the two arrows. The
 * DataTable footer uses it too, so a hand-built table pages the same way.
 *
 *   <Pager page={2} pageSize={10} total={42} onPage={setPage} />   known total
 *   <Pager page={2} hasNext={rows.length === size} onPage={setPage} />   open-ended (reads "Page 2")
 *
 * `page` is 1-based. With a known total it renders nothing for a single page unless `always`, so a
 * footer rule passed in `className` goes with it. The group sits at the right of its row.
 */
export function Pager({
  page, pageSize, total, hasNext, onPage, noun, disabled, always, className,
}: {
  page: number
  pageSize?: number
  total?: number
  /** For an unknown total: whether a next page exists. */
  hasNext?: boolean
  onPage: (page: number) => void
  /** "responses", "topics": appended to the count. */
  noun?: string
  disabled?: boolean
  always?: boolean
  className?: string
}) {
  const known = total != null && pageSize != null
  const pages = known ? Math.max(1, Math.ceil(total / pageSize)) : undefined
  if (known && pages! <= 1 && !always) return null
  const canNext = known ? page < pages! && total! > 0 : !!hasNext
  const label = !known
    ? <>Page <span className="font-medium text-foreground">{page}</span></>
    : total === 0
      ? '0 results'
      : <><span className="font-medium text-foreground">{(page - 1) * pageSize! + 1}-{Math.min(page * pageSize!, total!)}</span> of {total!.toLocaleString()}{noun ? ` ${noun}` : ''}</>
  return (
    <div className={cn('flex items-center justify-end', className)}>
      <div className="inline-flex h-9 items-center overflow-hidden rounded-field border border-input">
        <span className="border-r border-input px-3 text-sm whitespace-nowrap text-foreground-secondary">{label}</span>
        <button type="button" aria-label="Previous page" disabled={disabled || page <= 1} onClick={() => onPage(Math.max(1, page - 1))}
          className={cn(pagerButton, 'border-r border-input')}>
          <ChevronLeftIcon />
        </button>
        <button type="button" aria-label="Next page" disabled={disabled || !canNext} onClick={() => onPage(page + 1)}
          className={pagerButton}>
          <ChevronRightIcon />
        </button>
      </div>
    </div>
  )
}

const pagerButton = cn(
  'flex h-full w-9 items-center justify-center text-foreground-secondary transition-colors [&_svg]:size-4',
  'hover:bg-hover hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent',
)
