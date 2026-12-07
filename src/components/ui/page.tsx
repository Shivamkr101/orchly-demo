import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

/*
 * The content area of a page, under its header and tabs. Every page wraps its content in this, so
 * the side gutter, the space under the tabs and the gap between sections are the same everywhere
 * (tokens in theme.css: gutter, page-top, section).
 *
 *   stack  (default) a scrolling page of sections: charts, tables, cards, one after another,
 *          with the section gap between them
 *   fill   a page that fills the viewport and scrolls inside itself (an inbox, a board): the
 *          toolbar and the panel below it sit closer, and the panel takes the rest of the height
 *
 *   <PageBody>
 *     <Card>…</Card>
 *     <Card>…</Card>
 *   </PageBody>
 */
const pageBody = cva('flex flex-col px-gutter pt-page-top', {
  variants: {
    layout: {
      stack: 'gap-section pb-section',
      fill: 'h-full min-h-0 gap-4 pb-gutter',
    },
  },
  defaultVariants: { layout: 'stack' },
})

export function PageBody({
  layout,
  className,
  children,
}: VariantProps<typeof pageBody> & { className?: string; children: React.ReactNode }) {
  return <div className={cn(pageBody({ layout }), className)}>{children}</div>
}

/*
 * The filter bar above a page's content: everything that narrows WHAT you are looking at on the
 * left, and the date range, which narrows WHEN, on the right. One arrangement, so a page never
 * decides the order again: AI Visibility and Shopping both wear this, and any page with the same
 * pattern should.
 *
 *   <PageToolbar date={<DateRangePicker … />}>
 *     <BrandPicker /> <TopicMultiSelect … /> <PlatformMultiSelect … />
 *   </PageToolbar>
 */
export function PageToolbar({
  children,
  date,
  className,
}: {
  /** The filters, left to right in the order they narrow the data. */
  children: React.ReactNode
  /** The date range (and anything else that applies to the whole page), pinned right. */
  date?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('sticky top-0 z-20 bg-background px-gutter pt-page-top pb-4', className)}>
      <div className="flex items-center justify-between gap-6">
        <div className="flex flex-wrap items-center gap-3">{children}</div>
        {date && <div className="flex shrink-0 items-center gap-3">{date}</div>}
      </div>
    </div>
  )
}

/*
 * A page's own title block, the first thing inside PageBody: a neutral icon, the title, one quiet
 * line under it, and the page's actions on the right (the primary action is the black button).
 * It always sits in a column spaced by the section gap; the header's content follows closer than
 * two sections do, so it takes back the difference (page-header token in theme.css).
 *
 *   <PageHeader icon={FlagIcon} title="Strategy" description="What matters now" actions={<Button>…</Button>} />
 */
export function PageHeader({
  icon: Icon,
  title,
  description,
  actions,
  className,
}: {
  icon?: React.ComponentType<{ className?: string }>
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <header className={cn('-mb-[calc(var(--spacing-section)-var(--spacing-page-header))] flex items-start justify-between gap-4', className)}>
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="flex items-center gap-2.5 heading-page">
          {Icon && <Icon className="size-5.5 shrink-0 text-muted-foreground" />}
          {title}
        </h1>
        {description && <p className="max-w-2xl text-sm text-foreground-secondary">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  )
}
