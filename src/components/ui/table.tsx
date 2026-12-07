import * as React from 'react'

import { cn } from '@/lib/utils'

/*
 * Table markup, and the one place table spacing and type are defined. DataTable imports the class
 * strings below, so a static table and a DataTable read the same.
 *
 *   header  40 high, 14/20 in the ui weight, secondary colour
 *   row     44 high, hairline divider, faint hover, selected fill
 *   cell    12px side padding, 14/20 body text
 */
export const tableHeadClass = 'h-row-head px-4 text-left align-middle text-sm font-ui whitespace-nowrap text-foreground-secondary'
const tableRowClass = 'border-b border-border transition-colors hover:bg-hover data-[state=selected]:bg-active'
export const tableCellClass = 'h-row px-4 align-middle text-sm text-foreground'
/* `pinned` on a head or cell: the column stays put while the table scrolls sideways. */
const pinClass = 'sticky left-0 z-10 bg-background'

/* `containerClassName` sizes the scroll box (e.g. max-h-80), so a sticky TableHeader sticks inside it. */
const Table = React.forwardRef<
  HTMLTableElement,
  React.HTMLAttributes<HTMLTableElement> & { containerClassName?: string }
>(({ className, containerClassName, ...props }, ref) => (
  <div className={cn('relative w-full overflow-auto', containerClassName)}>
    <table ref={ref} className={cn('w-full caption-bottom border-collapse text-sm', className)} {...props} />
  </div>
))
Table.displayName = 'Table'

/* `sticky`: the header stays at the top of its scroll container, on the page background. */
const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement> & { sticky?: boolean }
>(({ className, sticky, ...props }, ref) => (
  <thead
    ref={ref}
    className={cn('[&_tr]:hover:bg-transparent', sticky && 'sticky top-0 z-20 bg-background', className)}
    {...props}
  />
))
TableHeader.displayName = 'TableHeader'

const TableBody = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <tbody ref={ref} className={cn('[&_tr:last-child]:border-0', className)} {...props} />
  ),
)
TableBody.displayName = 'TableBody'

const TableFooter = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => (
    <tfoot
      ref={ref}
      className={cn('border-t border-border bg-background text-foreground-secondary [&>tr]:last:border-b-0', className)}
      {...props}
    />
  ),
)
TableFooter.displayName = 'TableFooter'

/* group: a heading row that splits the rows below it (a date, a prompt), in the quiet header style. */
const TableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement> & { group?: boolean }
>(({ className, group, ...props }, ref) => (
  <tr
    ref={ref}
    className={cn(
      tableRowClass,
      group && 'bg-subtle hover:bg-subtle [&>td]:h-8 [&>td]:text-xs [&>td]:font-ui [&>td]:text-foreground-secondary',
      className,
    )}
    {...props}
  />
))
TableRow.displayName = 'TableRow'

const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement> & { pinned?: boolean }
>(({ className, pinned, ...props }, ref) => (
    <th
      ref={ref}
      className={cn(
        tableHeadClass,
        'has-[[role=checkbox]]:w-10 has-[[role=checkbox]]:pr-0',
        pinned && pinClass,
        className,
      )}
      {...props}
    />
  ),
)
TableHead.displayName = 'TableHead'

/* compact: 32 high, 8px sides, 12px text, for dense grids (heatmaps, narrow side tables). */
const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement> & { compact?: boolean; pinned?: boolean }
>(({ className, compact, pinned, ...props }, ref) => (
    <td
      ref={ref}
      className={cn(tableCellClass, 'py-2 has-[[role=checkbox]]:pr-0', compact && 'h-8 px-2 py-1 text-xs', pinned && pinClass, className)}
      {...props}
    />
  ),
)
TableCell.displayName = 'TableCell'

const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.HTMLAttributes<HTMLTableCaptionElement>>(
  ({ className, ...props }, ref) => (
    <caption ref={ref} className={cn('mt-4 text-sm text-foreground-secondary', className)} {...props} />
  ),
)
TableCaption.displayName = 'TableCaption'

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell }
