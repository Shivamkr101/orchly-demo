'use client'
import { ChevronDownIcon, ChevronUpIcon, ChevronUpDownIcon } from '@heroicons/react/16/solid'
import React from 'react'
import { flexRender, type Header } from '@tanstack/react-table'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { cn } from '@/lib/utils'
import { InfoTip } from '@/components/ui/info-tip'
import { tableHeadClass } from '@/components/ui/table'
import { alignCenter, alignRight } from './types'
/** A header cell: sortable label (hover-reveal icon) + drag-to-reorder (dim source + drop line) + resize handle. */
export function HeaderCell<T>({ header, draggable, pinnedLeft, lastPinned, sticky, active, over }: { header: Header<T, unknown>; draggable: boolean; pinnedLeft?: number; lastPinned?: boolean; sticky: boolean; active: boolean; over: boolean }) {
  const pinned = pinnedLeft !== undefined
  const sortable = useSortable({ id: header.column.id, disabled: !draggable })
  const right = alignRight(header.column)
  const canSort = header.column.getCanSort()
  const sorted = header.column.getIsSorted() as false | 'asc' | 'desc'
  const resizing = header.column.getIsResizing()
  const infoMeta = header.column.columnDef.meta?.info
  const info: { body: string; formula?: string } | null =
    typeof infoMeta === 'string' ? { body: infoMeta } : infoMeta?.body ? infoMeta : null
  // Tooltip title: the header string, or meta.label when the header renders custom content (e.g. a logo).
  const headerText = typeof header.column.columnDef.header === 'string'
    ? header.column.columnDef.header
    : (header.column.columnDef.meta?.label ?? '')
  const style: React.CSSProperties = {
    width: header.getSize(),
    maxWidth: header.getSize(),
    ...(pinned ? { left: pinnedLeft } : {}),
    ...(draggable ? { transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition } : {}),
  }

  return (
    <th
      ref={draggable ? sortable.setNodeRef : undefined}
      colSpan={header.colSpan}
      style={style}
      onClick={canSort && !resizing ? header.column.getToggleSortingHandler() : undefined}
      className={cn(
        tableHeadClass,
        'group relative border-b border-border select-none transition-colors',
        right ? 'text-right' : alignCenter(header.column) ? 'text-center' : 'text-left',
        sticky && 'sticky top-0 z-20',
        pinned && 'sticky z-30',
        lastPinned && 'shadow-[1px_0_0_0_var(--color-border)]',
        draggable ? 'cursor-grab active:cursor-grabbing' : canSort && 'cursor-pointer',
        canSort && 'hover:text-foreground',
        active && 'opacity-40',
        over ? 'bg-selected' : 'bg-background',
      )}
      {...(draggable ? { ...sortable.attributes, ...sortable.listeners } : {})}
    >
      {header.isPlaceholder ? null : (
        <div className={cn('flex items-center gap-1', right && 'justify-end', alignCenter(header.column) && 'justify-center')}>
          {flexRender(header.column.columnDef.header, header.getContext())}
          {info && <InfoTip title={headerText} formula={info.formula}>{info.body}</InfoTip>}
          {canSort && (sorted === 'asc' ? <ChevronUpIcon className="size-4 text-foreground-secondary" />
            : sorted === 'desc' ? <ChevronDownIcon className="size-4 text-foreground-secondary" />
            : <ChevronUpDownIcon className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />)}
        </div>
      )}
      {header.column.getCanResize() && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={header.getResizeHandler()}
          onTouchStart={header.getResizeHandler()}
          onClick={(e) => e.stopPropagation()}
          className={cn('absolute top-0 right-0 h-full w-1 cursor-col-resize touch-none select-none',
            resizing ? 'bg-primary' : 'opacity-0 group-hover:opacity-100 bg-border-emphasis hover:bg-primary')}
        />
      )}
    </th>
  )
}

