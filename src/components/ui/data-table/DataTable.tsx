'use client'
/**
 * The app's one table, on TanStack Table: shared styling, client or server sorting and paging, column
 * reorder, visibility and pinning, grouped headers, row selection with bulk actions, and row
 * virtualization for long lists. Columns are TanStack ColumnDef<T>; the meta in types.ts adds
 * alignment, a menu label, an info tip, a trailing anchor and wrapping.
 */
import { ChevronRightIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { ChevronDownIcon } from '@heroicons/react/16/solid'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, getFilteredRowModel, flexRender, type Row, type RowSelectionState, type SortingState, type Updater, type VisibilityState } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { DndContext, DragOverlay, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent, type DragOverEvent } from '@dnd-kit/core'
import { restrictToHorizontalAxis } from '@dnd-kit/modifiers'
import { SortableContext, horizontalListSortingStrategy, arrayMove } from '@dnd-kit/sortable'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Pager } from '@/components/ui/pager'
import { tableCellClass } from '@/components/ui/table'
import { popoverSurface } from '@/components/ui/menu-styles'
import { alignCenter, alignRight, wraps, SELECT_COLUMN_ID, DataTableFrameContext, type DataTableProps, type TableColumn } from './types'
import { HeaderCell } from './header-cell'
import { RowActionsBar, RowActionsButton } from './row-actions'
import { ColumnsButton } from './columns-button'
export type { ColumnDef } from '@tanstack/react-table'
export { SELECT_COLUMN_ID, DataTableFrameContext, type DataTableProps, type RowAction } from './types'

/** A column's id as TanStack resolves it: its id, else its accessor key. */
function columnId<T>(c: TableColumn<T>): string | undefined {
  return c.id ?? ('accessorKey' in c && c.accessorKey != null ? String(c.accessorKey) : undefined)
}

export function DataTable<T = unknown>(props: DataTableProps<T>) {
  const {
    columns, rows, loading, getRowId, pagination = 'client', pageSize = 25,
    pageSizeOptions = [10, 25, 50, 100], onPageSizeChange, page, total, onPageChange, onSortChange, initialSort,
    enableReorder = true, enableHideColumns = true, pinFirstColumn = false,
    toolbar, toolbarRight, subToolbar, className, height, bordered = true, empty,
    virtualize, onTableReady, onRowClick, renderSubRow, onRowExpand,
    rowHeight = 52, // --spacing-row; the virtualiser needs it as a number
    enableRowSelection = false, rowActions, actionsLabel = 'Actions', actionsPlacement = 'toolbar',
    searchable, searchPlaceholder = 'Search…', searchAlign = 'left', onSearchChange, initialSearch,
    initialColumnVisibility, refreshing,
  } = props
  // A surface that frames the table (a drawer) can turn the sticky header on for every table in it.
  const frame = React.useContext(DataTableFrameContext)
  const stickyHeader = props.stickyHeader ?? frame.stickyHeader
  const stickyHeaderOffset = props.stickyHeaderOffset ?? frame.stickyHeaderOffset ?? 260
  // Skeletons only when there is nothing to keep on screen; rows plus `loading` is a refresh.
  const showSkeleton = !!loading && !rows?.length
  const isRefreshing = !showSkeleton && (!!refreshing || !!loading)

  const server = pagination === 'server'
  const [sorting, setSorting] = useState<SortingState>(initialSort ? [{ id: initialSort.colId, desc: initialSort.dir === 'desc' }] : [])
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(initialColumnVisibility ?? {})
  const [columnOrder, setColumnOrder] = useState<string[]>([])
  const [clientPagination, setClientPagination] = useState({ pageIndex: 0, pageSize })
  const [internalSize, setInternalSize] = useState(pageSize)
  /*
   * The input stays fully controlled so typing never lags, while the value the table actually
   * filters on is deferred: React keeps the keystroke responsive and re-filters when it can. On a
   * server-filtered table the query is handed up instead and no local filtering happens.
   */
  const [searchInput, setSearchInput] = useState(initialSearch ?? '')
  const deferredSearch = React.useDeferredValue(searchInput)
  const globalFilter = onSearchChange ? '' : deferredSearch
  /*
   * Why the table decides this and the caller does not: the search box lives here, so only this
   * component knows whether the reason there are no rows is something the reader typed.
   */
  const searching = searchInput.trim().length > 0
  const clearFilters = React.useCallback(() => {
    setSearchInput('')
    props.empty?.onClear?.()
  }, [props.empty])

  // Only a change is reported: the mount value is what the caller seeded (or empty), so echoing it
  // back would refetch a server table for nothing.
  const reportedSearch = useRef(initialSearch ?? '')
  useEffect(() => {
    if (deferredSearch === reportedSearch.current) return
    reportedSearch.current = deferredSearch
    if (pagination === 'client') setClientPagination((p) => (p.pageIndex === 0 ? p : { ...p, pageIndex: 0 }))
    onSearchChange?.(deferredSearch)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredSearch])

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})

  /**
   * The checkbox column, prepended rather than asked of every caller: selection is table behaviour,
   * not data. The header box selects everything on the current page (not the whole server-side set,
   * which we cannot act on), and both boxes stop propagation so ticking a row in a clickable table
   * doesn't also open it.
   */
  const allColumns = useMemo<TableColumn<T>[]>(() => {
    if (!enableRowSelection) return columns
    const selectCol: TableColumn<T> = {
      id: SELECT_COLUMN_ID,
      size: 44,
      minSize: 44,
      enableSorting: false,
      enableHiding: false,
      enableResizing: false,
      meta: { align: 'center', label: 'Select' },
      header: ({ table: t }) => (
        <div className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={t.getIsAllPageRowsSelected() ? true : t.getIsSomePageRowsSelected() ? 'indeterminate' : false}
            onCheckedChange={(v) => t.toggleAllPageRowsSelected(!!v)}
            aria-label="Select all rows on this page"
          />
        </div>
      ),
      cell: ({ row }) => (
        <div className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(v) => row.toggleSelected(!!v)}
            aria-label="Select row"
          />
        </div>
      ),
    }
    return [selectCol, ...columns]
  }, [columns, enableRowSelection])

  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const toggleExpanded = (id: string, row: T) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else { next.add(id); onRowExpand?.(row) }
      return next
    })
  }

  const handleSortingChange = (updater: Updater<SortingState>) => {
    const next: SortingState = typeof updater === 'function' ? updater(sorting) : updater
    setSorting(next)
    if (server && onSortChange) { const s = next[0]; onSortChange(s ? { colId: s.id, dir: s.desc ? 'desc' : 'asc' } : null) }
  }

  const table = useReactTable({
    data: rows,
    columns: allColumns,
    state: { sorting, columnVisibility, columnOrder, globalFilter, rowSelection, ...(pagination === 'client' ? { pagination: clientPagination } : {}) },
    getRowId: getRowId ? (row) => getRowId(row) : undefined,
    enableRowSelection,
    onRowSelectionChange: setRowSelection,
    onSortingChange: handleSortingChange,
    onColumnVisibilityChange: setColumnVisibility,
    onColumnOrderChange: setColumnOrder,
    onPaginationChange: pagination === 'client' ? setClientPagination : undefined,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: server ? undefined : getSortedRowModel(),
    getFilteredRowModel: searchable && !onSearchChange ? getFilteredRowModel() : undefined,
    getPaginationRowModel: pagination === 'client' ? getPaginationRowModel() : undefined,
    manualSorting: server,
    manualPagination: pagination !== 'client',
    enableSortingRemoval: true,
    enableColumnResizing: true,
    columnResizeMode: 'onChange',
    defaultColumn: { minSize: 64, size: 160 },
  })

  /*
   * Keep column order in step with the column set (drag-reorder needs a list to permute).
   *
   * Not a one-time seed: TanStack renders any column MISSING from `columnOrder` at the end, so a
   * stored order that predates a column puts it last. That is how the injected checkbox column ended
   * up as the final column. So: seed when empty, drop ids that no longer exist, append new ones in
   * their defined position, and always pin the checkbox to the front.
   */
  /** Ids the caller asked to keep at the end (meta.trailing), e.g. a row-actions column. */
  const trailingIds = useMemo(
    () => new Set(allColumns.filter((c) => c.meta?.trailing).map(columnId)),
    [allColumns],
  )
  /** Checkbox first, trailing columns last, data in between. Applied after every order change. */
  const anchorOrder = React.useCallback((ids: string[]) => {
    const lead = ids.includes(SELECT_COLUMN_ID) ? [SELECT_COLUMN_ID] : []
    const tail = ids.filter((id) => trailingIds.has(id))
    const mid = ids.filter((id) => id !== SELECT_COLUMN_ID && !trailingIds.has(id))
    return [...lead, ...mid, ...tail]
  }, [trailingIds])

  const columnIdsKey = allColumns.map(columnId).join('|')
  useEffect(() => {
    const defined = table.getAllLeafColumns().map((c) => c.id)
    setColumnOrder((old) => {
      const kept = old.filter((id) => defined.includes(id))
      const merged = kept.length ? [...kept, ...defined.filter((id) => !kept.includes(id))] : defined
      const next = anchorOrder(enableRowSelection
        ? [SELECT_COLUMN_ID, ...merged.filter((id) => id !== SELECT_COLUMN_ID)]
        : merged)
      // Same list → same array, so this never loops.
      return next.length === old.length && next.every((id, i) => id === old[i]) ? old : next
    })
     
  }, [table, columnIdsKey, enableRowSelection, anchorOrder])

  // Publish the table instance for callers rendering our controls elsewhere (see onTableReady).
  useEffect(() => { onTableReady?.(table) }, [table, onTableReady])

  const headerGroups = table.getHeaderGroups()
  const grouped = headerGroups.length > 1
  const canReorder = enableReorder && !grouped
  const leafCols = table.getVisibleLeafColumns()
  /*
   * Freezing the first column means the first column a reader recognises, which is not always the
   * leftmost one: turning on row selection injects a 44px checkbox in front, so pinning "the first
   * column" pinned the checkbox and let the title scroll away, which is the one thing freezing was
   * meant to prevent.
   *
   * So both are pinned when selection is on, each offset by the width of what is pinned before it.
   */
  const pinnedLefts = useMemo(() => {
    const m = new Map<string, number>()
    if (!pinFirstColumn) return m
    const ids = leafCols[0]?.id === SELECT_COLUMN_ID
      ? [leafCols[0], leafCols[1]].filter(Boolean)
      : [leafCols[0]].filter(Boolean)
    let left = 0
    for (const c of ids) { m.set(c!.id, left); left += c!.getSize() }
    return m
  }, [pinFirstColumn, leafCols])
  const lastPinnedId = pinFirstColumn ? [...pinnedLefts.keys()].pop() : undefined
  const colCount = leafCols.length

  const [activeId, setActiveId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const onDragStart = (e: DragStartEvent) => setActiveId(e.active.id as string)
  const onDragOver = (e: DragOverEvent) => setOverId((e.over?.id as string) ?? null)
  const clearDrag = () => { setActiveId(null); setOverId(null) }
  const onDragEnd = (e: DragEndEvent) => {
    clearDrag()
    const { active, over } = e
    if (!over || active.id === over.id) return
    setColumnOrder((old) => {
      const ids = old.length ? old : table.getAllLeafColumns().map((c) => c.id)
      const next = arrayMove(ids, ids.indexOf(active.id as string), ids.indexOf(over.id as string))
      // The checkbox leads and the actions trail, whatever was dragged where.
      return anchorOrder(next)
    })
  }
  const labelFor = (id: string) => {
    const cd = table.getColumn(id)?.columnDef
    return cd?.meta?.label ?? (typeof cd?.header === 'string' ? cd.header : id)
  }

  // Pagination footer values
  const size = onPageSizeChange ? pageSize : (pagination === 'client' ? clientPagination.pageSize : internalSize)
  const footer = pagination === false ? null : server
    ? { current: page ?? 0, totalRows: total ?? 0 }
    : { current: clientPagination.pageIndex, totalRows: table.getFilteredRowModel().rows.length }

  const changeSize = (s: number) => {
    if (server) { onPageSizeChange?.(s); onPageChange?.(0) }
    else if (pagination === 'client') { table.setPageSize(s) }
    else { setInternalSize(s) }
  }
  const goTo = (p: number) => { if (server) onPageChange?.(p); else table.setPageIndex(p) }

  const bodyRows = table.getRowModel().rows
  const selectedRows = enableRowSelection ? table.getSelectedRowModel().rows.map((r) => r.original) : []
  const showToolbar = toolbar || toolbarRight || enableHideColumns || searchable
  const searchBox = (
    <Input
      icon={MagnifyingGlassIcon}
      value={searchInput}
      onChange={(e) => setSearchInput(e.target.value)}
      placeholder={searchPlaceholder}
      className="w-56"
    />
  )

  // Row virtualization: opt-in, or automatic when pagination is off and the row count is large.
  const virtual = !renderSubRow && (virtualize ?? (pagination === false && bodyRows.length > 100))
  const scrollRef = useRef<HTMLDivElement>(null)
  const rowVirtualizer = useVirtualizer({
    count: bodyRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight, // real heights are measured after mount
    overscan: 10,
    enabled: virtual,
  })
  const virtualItems = virtual ? rowVirtualizer.getVirtualItems() : []
  // Spacer rows above/below the rendered window keep the scrollbar sized to the full list.
  const padTop = virtualItems.length ? virtualItems[0].start : 0
  const padBottom = virtualItems.length ? rowVirtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end : 0
  // Virtualization needs a bounded scroll area; fall back to 600px when the consumer didn't set one.
  const scrollHeight = height ?? (virtual ? 600 : stickyHeader ? `calc(100vh - ${stickyHeaderOffset}px)` : undefined)

  const renderRow = (row: Row<T>, measureRef?: (el: HTMLTableRowElement | null) => void, index?: number) => {
    const isOpen = expanded.has(row.id)
    const clickable = !!onRowClick || !!renderSubRow
    return (
      <React.Fragment key={row.id}>
        <tr
          ref={measureRef}
          data-index={index}
          onClick={
            renderSubRow ? () => toggleExpanded(row.id, row.original)
              : onRowClick ? () => onRowClick(row.original)
              : undefined
          }
          // `group/row` lets a cell reveal controls on row hover (see the agent board's table).
          // A ticked or opened row takes the page's active grey, the sidebar's own colour.
          data-state={row.getIsSelected() || isOpen ? 'selected' : undefined}
          className={cn('group/row transition-colors hover:bg-hover data-[state=selected]:bg-active', clickable && 'cursor-pointer')}
        >
          {row.getVisibleCells().map((cell, ci) => {
            /*
             * truncate (clip, ellipsis, no wrap) below, on every cell.
             *
             * table-fixed and an explicit width tell a cell how wide it IS, not what to do with
             * content that does not fit, and the two defaults are both wrong for a table. Left to
             * spill, a long document title ran straight across Source and Status and sat on top of
             * them. Left to wrap, a long value does something worse than look bad in its own cell:
             * it grows the ROW, so one sample URL in a narrow column made every other cell in that
             * row eight lines tall. Clipping is the right answer whichever cell is at fault, and it
             * means a cell that forgets its own min-w-0 degrades to an ellipsis rather than to
             * overlapping text or a wall. A column that really does want a paragraph says so with
             * `meta.wrap`.
             */
            const right = alignRight(cell.column)
            const pinnedLeft = pinnedLefts.get(cell.column.id)
            const pinned = pinnedLeft !== undefined
            const overCol = overId === cell.column.id && activeId !== cell.column.id
            return (
              <td key={cell.id}
                style={{ width: cell.column.getSize(), maxWidth: cell.column.getSize(), height: rowHeight,
                  ...(pinned ? { left: pinnedLeft } : {}) }}
                className={cn(tableCellClass, wraps(cell.column) ? 'overflow-hidden' : 'truncate', 'border-b border-border transition-colors',
                  right && 'text-right', alignCenter(cell.column) && 'text-center',
                  pinned && 'sticky z-10',
                  // border-collapse hands the boundary to the scrolling neighbour, which then paints
                  // over it; a shadow belongs to this cell and stays put.
                  cell.column.id === lastPinnedId && 'shadow-[1px_0_0_0_var(--color-border)]',
                  // A pinned cell needs its own opaque background or the scrolling columns show
                  // through it, but a flat bg-white also paints over the row's hover tint and leaves
                  // the frozen column stubbornly white while the rest of the row lights up.
                  overCol ? 'bg-selected' : pinned ? 'bg-background group-hover/row:bg-subtle group-data-[state=selected]/row:bg-active' : '')}>
                {/* The expand chevron belongs to the first DATA cell, never the checkbox cell. */}
                {renderSubRow && ci === (enableRowSelection ? 1 : 0) ? (
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="shrink-0 text-muted-foreground">
                      {isOpen
                        ? <ChevronDownIcon className="size-4 text-foreground" />
                        : <ChevronRightIcon className="size-4" />}
                    </span>
                    <div className="min-w-0 flex-1">{flexRender(cell.column.columnDef.cell, cell.getContext())}</div>
                  </div>
                ) : (
                  flexRender(cell.column.columnDef.cell, cell.getContext())
                )}
              </td>
            )
          })}
        </tr>
        {renderSubRow && isOpen && (
          <tr>
            <td colSpan={colCount} className="border-b border-border bg-subtle p-0">
              {renderSubRow(row.original)}
            </td>
          </tr>
        )}
      </React.Fragment>
    )
  }

  const theadRows = (
    <thead>
      {headerGroups.map((hg, gi) => {
        const isLeafRow = gi === headerGroups.length - 1
        const headerCells = hg.headers.map((header) => (
          <HeaderCell key={header.id} header={header} draggable={canReorder && isLeafRow && header.column.id !== SELECT_COLUMN_ID}
            pinnedLeft={pinnedLefts.get(header.column.id)} lastPinned={header.column.id === lastPinnedId} sticky={!!scrollHeight}
            active={activeId === header.column.id} over={overId === header.column.id && activeId !== header.column.id} />
        ))
        return (
          <tr key={hg.id}>
            {canReorder && isLeafRow
              ? <SortableContext items={hg.headers.map((h) => h.column.id)} strategy={horizontalListSortingStrategy}>{headerCells}</SortableContext>
              : headerCells}
          </tr>
        )
      })}
    </thead>
  )

  return (
    <div className={cn('w-full', className)}>
      {showToolbar && (
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-2">
            {searchable && searchAlign === 'left' && searchBox}
            {toolbar}
          </div>
          <div className="flex items-center gap-2">
            {searchable && searchAlign === 'right' && searchBox}
            {toolbarRight}
            {enableHideColumns && <ColumnsButton table={table} />}
            {/* Bulk actions sit last, after Columns. Always present so the capability is discoverable
                before anything is ticked; it just does nothing until a row is selected. */}
            {enableRowSelection && !!rowActions?.length && actionsPlacement === 'toolbar' && (
              <RowActionsButton
                label={actionsLabel}
                actions={rowActions}
                rows={selectedRows}
                onDone={() => table.resetRowSelection()}
              />
            )}
          </div>
        </div>
      )}

      {subToolbar && <div className="mb-2 flex items-center gap-2">{subToolbar}</div>}

      <div className={cn('relative overflow-hidden', bordered && 'rounded-xl border border-border')}>
        {isRefreshing && (
          <div role="progressbar" aria-label="Updating" className="absolute inset-x-0 top-0 z-30 h-0.5 bg-foreground/25 motion-safe:animate-pulse" />
        )}
        <div ref={scrollRef} className="overflow-x-auto" style={scrollHeight ? { maxHeight: scrollHeight, overflowY: 'auto' } : undefined}>
          <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToHorizontalAxis]}
            onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={clearDrag}>
            <table className="table-fixed border-collapse text-sm" style={{ width: table.getTotalSize(), minWidth: '100%' }}>
              {theadRows}
              <tbody className={cn('transition-opacity', isRefreshing && 'opacity-60')} aria-busy={isRefreshing || undefined}>
                {showSkeleton ? (
                  Array.from({ length: 10 }).map((_, i) => (
                    <tr key={i}>
                      {leafCols.map((c) => (
                        <td key={c.id} className="border-b border-border px-3 py-3"><Skeleton className={cn('h-4', alignRight(c) ? 'ml-auto w-12' : 'w-full')} /></td>
                      ))}
                    </tr>
                  ))
                ) : bodyRows.length === 0 ? (
                  <tr><td colSpan={colCount} className="p-0">
                    <EmptyState
                      variant="table"
                      title={empty?.title ?? 'Nothing here yet'}
                      description={empty?.description}
                      action={empty?.action}
                      filtered={searching || empty?.filtered}
                      onClearFilters={searching || empty?.onClear ? clearFilters : undefined}
                    />
                  </td></tr>
                ) : virtual ? (
                  <>
                    {padTop > 0 && <tr aria-hidden><td colSpan={colCount} style={{ height: padTop, padding: 0, border: 0 }} /></tr>}
                    {virtualItems.map((vi) => renderRow(bodyRows[vi.index], rowVirtualizer.measureElement, vi.index))}
                    {padBottom > 0 && <tr aria-hidden><td colSpan={colCount} style={{ height: padBottom, padding: 0, border: 0 }} /></tr>}
                  </>
                ) : (
                  bodyRows.map((row) => renderRow(row))
                )}
              </tbody>
            </table>
            <DragOverlay dropAnimation={null}>
              {activeId ? (
                <div className={cn(popoverSurface, 'inline-flex h-10 items-center rounded-lg px-3 text-xs font-ui')}>
                  {labelFor(activeId)}
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        </div>
      </div>

      {footer && (
        <div className="mt-1 flex items-center justify-end gap-3 px-1 py-3">
          <Select value={String(size)} onValueChange={(v) => changeSize(Number(v))}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[...new Set([...pageSizeOptions, size])].sort((a, b) => a - b).map((o) => (
                <SelectItem key={o} value={String(o)}>{o} per page</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Pager page={footer.current + 1} pageSize={size} total={footer.totalRows} onPage={(p) => goTo(p - 1)} disabled={loading} always />
        </div>
      )}

      {/* Fixed to the bottom of the viewport (SelectionBar portals it), so where it sits in the DOM
          does not affect where it appears and a long table never hides it below the fold. */}
      {/* Room below the last row and the pager, so the floating bar never sits on top of them. */}
      {enableRowSelection && !!rowActions?.length && actionsPlacement === 'footer' && selectedRows.length > 0 && (
        <div aria-hidden className="h-12" />
      )}
      {enableRowSelection && !!rowActions?.length && actionsPlacement === 'footer' && (
        <RowActionsBar
          actions={rowActions}
          rows={selectedRows}
          onDone={() => table.resetRowSelection()}
          onClear={() => table.resetRowSelection()}
        />
      )}
    </div>
  )
}

