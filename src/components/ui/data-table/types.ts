import React from 'react'
import { type ColumnMeta, type RowData, type ColumnDef, type VisibilityState, type Table as TanTable } from '@tanstack/react-table'

// Column meta the base table understands: align numeric columns + a label for the Columns dropdown.
declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends import('@tanstack/react-table').RowData, TValue> {
    align?: 'left' | 'right' | 'center'
    label?: string
    /**
     * Opt this column into an info icon beside its header. Pass the explanation, plus a formula
     * where the calculation is the thing people actually want. Columns that leave it unset render
     * exactly as before, so this is per-column and never automatic.
     */
    info?: string | { body: string; formula?: string }
    /**
     * Anchor this column to the END, the way the checkbox column is anchored to the start.
     *
     * For a row-actions column: it is chrome rather than data, so it should not drift. Without it,
     * any column added later lands after it (TanStack renders unknown columns last, and the order
     * effect appends them), which puts the buttons in the middle of the data.
     */
    trailing?: boolean
    /**
     * Let this column's cells wrap onto more than one line.
     *
     * Off by default, because a wrapping cell does not just look different, it changes the row: the
     * row grows to fit the tallest cell in it, so one long sample URL in a 140px column turned a
     * 52px row into an eight-line block and the table into a wall. `rowHeight` is also what the
     * virtualiser estimates with, so rows that grow make it measure twice. Opt in only where the
     * content is genuinely a paragraph and the row is meant to be tall.
     */
    wrap?: boolean
  }
}

/** Column meta read through a column of any row type. */
const metaOf = (col: { columnDef: { meta?: ColumnMeta<RowData, unknown> } }) => col.columnDef.meta
export const alignRight = (col: Parameters<typeof metaOf>[0]) => metaOf(col)?.align === 'right'
export const alignCenter = (col: Parameters<typeof metaOf>[0]) => metaOf(col)?.align === 'center'
export const wraps = (col: Parameters<typeof metaOf>[0]) => metaOf(col)?.wrap === true

/** Id of the injected checkbox column. Reserved: a caller must not use it for a real column. */
export const SELECT_COLUMN_ID = '__select'

/**
 * One entry in the bulk Actions menu. `onSelect` gets the selected rows; the table clears the
 * selection afterwards, so a handler only has to do the work (and can be async).
 */
export interface RowAction<T> {
  label: string
  onSelect: (rows: T[]) => void | Promise<void>
  icon?: React.ComponentType<{ className?: string }>
  /** Renders in red. Use for anything that removes data. */
  destructive?: boolean
  /**
   * One side of a decision, drawn the way every decision in the app is: approve is the green yes
   * (Shortlist, Approve), reject the no that turns red on hover (Not relevant). Reject is for
   * judgements; removing data is `destructive`.
   */
  decision?: 'approve' | 'reject'
  /**
   * Spends credits and returns data the table did not have. Its cost shows in the spend style, so
   * the bill is visible before the click.
   */
  enrich?: boolean
  /**
   * What this action will cost, for the current selection.
   *
   * A function rather than a number because a bulk action's price scales with what is ticked, and
   * the whole point of showing it is that it answers "what will THIS click cost"; a per-row figure
   * the reader has to multiply themselves is barely better than no figure.
   *
   * Return null when there is nothing to charge, and the chip is not rendered.
   */
  cost?: (rows: T[]) => number | null
  /** One line for the cost tooltip, when the default sentence is not specific enough. */
  costHint?: (rows: T[]) => string | undefined
  /** Disable the entry for a given selection (e.g. "only one at a time"). */
  disabled?: (rows: T[]) => boolean
  /** Leave the entry out for a given selection (e.g. Activate when nothing selected is paused). */
  hidden?: (rows: T[]) => boolean
  /**
   * Ask before running. `true` takes sensible defaults; the object overrides the copy.
   *
   * Opt-in rather than automatic for destructive actions, because several pages already open their
   * own dialog before calling onSelect, and defaulting this on would ask them twice. New callers
   * should set it here and delete their own.
   *
   * `description` takes the selected rows, so a confirmation can name what is about to happen
   * instead of saying "these items".
   */
  confirm?: true | {
    title?: string | ((rows: T[]) => string)
    description?: string | ((rows: T[]) => string)
    /** Text on the confirming button. Defaults to the action's own label. */
    confirmLabel?: string
  }
}

interface TableEmpty {
  /** The line for a table nobody has filled yet. Sentence case, no full stop. */
  title: string
  description?: string
  /** The action that fills it: the page's own primary button, not a dead-end sentence. */
  action?: React.ReactNode
  /** True when filters the page owns (outside this table's search box) are hiding rows. */
  filtered?: boolean
  /** Clears those filters. The table clears its own search box alongside it. */
  onClear?: () => void
}

/**
 * Defaults for every DataTable inside a surface that frames it: a drawer sets a sticky header with
 * its own chrome as the offset, so the header and pager stay in view while the rows scroll, without
 * each table component taking the props. A table's own props still win.
 */
export const DataTableFrameContext = React.createContext<{ stickyHeader?: boolean; stickyHeaderOffset?: number }>({})

/**
 * A column of any value type. TanStack types each column by its value, so a list of mixed columns
 * needs `any` there: ColumnDef<T, unknown> rejects accessor columns.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TableColumn<T> = ColumnDef<T, any>

export interface DataTableProps<T = unknown> {
  columns: TableColumn<T>[]
  rows: T[]
  /**
   * Nothing to show yet: skeleton rows. Pass it only when there is no data (e.g. `isPending`), never
   * while refetching rows already on screen; if rows are passed alongside it the table keeps them and
   * behaves as `refreshing` rather than blanking.
   */
  loading?: boolean
  /**
   * New rows are on the way for a filter, sort or page change: the current rows stay, dimmed, under
   * a thin progress bar (e.g. `isFetching && isPlaceholderData`).
   */
  refreshing?: boolean
  getRowId?: (row: T) => string
  /** false = no pagination; 'client' = paginate rows in-memory; 'server' = controlled (page/total/onPageChange). */
  pagination?: false | 'client' | 'server'
  pageSize?: number
  pageSizeOptions?: number[]                 // page-size dropdown choices (default 10/25/50/100)
  onPageSizeChange?: (size: number) => void  // required for server mode so the parent refetches
  page?: number                              // 0-based, server mode
  total?: number                             // server mode total row count
  onPageChange?: (page: number) => void
  onSortChange?: (sort: { colId: string; dir: 'asc' | 'desc' } | null) => void
  initialSort?: { colId: string; dir: 'asc' | 'desc' }
  enableReorder?: boolean     // default true (drag column headers)
  enableHideColumns?: boolean // default true (Columns dropdown)
  pinFirstColumn?: boolean    // default false (sticky first column)
  toolbar?: React.ReactNode       // left of the toolbar row
  toolbarRight?: React.ReactNode  // right (before the Columns button)
  /** A second toolbar row under the first, for things like a filter bar. Hidden when null. */
  subToolbar?: React.ReactNode
  className?: string
  height?: number | string        // set for a fixed-height scroll area with a sticky header
  /**
   * Keep the header visible while a long table is read.
   *
   * The header can only stick inside a scrolling box, and the table already sits in one to allow
   * horizontal scrolling, but it has no height, so nothing ever scrolls vertically within it and
   * the header scrolls away with the page. Turning this on gives that box the rest of the viewport,
   * so the rows scroll under a header that stays put.
   */
  stickyHeader?: boolean
  /** Page chrome above the table (app header, tabs, filter row). Default 260px. */
  stickyHeaderOffset?: number
  bordered?: boolean              // default true; false removes the outer border
  /**
   * What the table says with no rows. One shape, because the two reasons a table is empty need
   * opposite words and opposite buttons: nothing has been added yet, or a search is hiding what is
   * there. The table already owns its search box, so it flips to the no-matches wording on its own;
   * `filtered` is for filters the page owns above it.
   */
  empty?: TableEmpty
  /**
   * Columns hidden until someone turns them on in the Columns menu, as `{ columnId: false }`. For a
   * wide table where some metrics are useful but not first-glance.
   */
  initialColumnVisibility?: VisibilityState
  /**
   * Row virtualization (tanstack/react-virtual): only the visible rows are mounted, so huge lists scroll
   * smoothly. Opt-in via `virtualize`, and automatic when pagination is off and there are >100 rows.
   * Needs a fixed-height scroll area; defaults to 600px when `height` isn't set. Pass false to force off.
   */
  virtualize?: boolean
  /**
   * Hands the TanStack table instance back to the caller so the built-in controls (currently
   * the Columns dropdown) can be rendered somewhere else on the page. Use with
   * `enableHideColumns={false}` to avoid rendering it twice, and pair with `<ColumnsButton />`,
   * which is exported from this module. Lets a page put table controls in an existing filter
   * bar instead of forcing a second toolbar row above the table.
   */
  onTableReady?: (table: TanTable<T>) => void
  /**
   * Makes rows clickable. Interactive cells (editable selects, row menus) already stop propagation
   * on their own, so this fires only for clicks on the row itself.
   */
  onRowClick?: (row: T) => void
  /**
   * Expandable rows: return the panel to show underneath a row, and the table adds a chevron to the
   * first cell plus a full-width row beneath it. Rendered only while open, so a consumer can load
   * the detail lazily. Virtualization measures real heights, so open panels stay in sync.
   */
  renderSubRow?: (row: T) => React.ReactNode
  /** Fired the first time a row opens, so a consumer can fetch its detail lazily. */
  onRowExpand?: (row: T) => void
  /**
   * Search box at the left of the toolbar. Filters rows in the browser across every column's text.
   *
   * Server-paginated tables should pass `onSearchChange` as well and filter server-side instead:
   * a client-only box would search the page on screen and silently miss every other row.
   */
  /**
   * Row height in px. The default 44 suits one line of text; a cell that stacks a title over a
   * subtitle needs more room or the two lines sit on top of each other.
   */
  rowHeight?: number
  /**
   * Checkbox column in front of the first column, plus a bulk Actions button at the end of the
   * toolbar. Turn it on together with `rowActions`: selecting rows with nothing to do with them is
   * just decoration. Needs `getRowId` on a server-paginated table, or a selection made on page 2
   * cannot be told apart from the same index on page 1.
   */
  enableRowSelection?: boolean
  /** Entries in the Actions menu. The button appears only while at least one row is selected. */
  rowActions?: RowAction<T>[]
  /** Label on the bulk-actions button. Default 'Actions'. */
  actionsLabel?: string
  /**
   * Where `rowActions` appear. 'toolbar' (default) is the dropdown button above the table;
   * 'footer' is a dark bar that floats over the bottom of the screen while rows are selected,
   * showing each action as its own button (see RowActionsBar).
   *
   * Prefer 'footer' when the actions would otherwise want a per-row actions column: a column
   * repeats the same buttons on every row and costs width always, where this costs nothing until
   * something is ticked.
   */
  actionsPlacement?: 'toolbar' | 'footer'
  searchable?: boolean
  searchPlaceholder?: string
  /** Which end of the toolbar the search box sits at. Default 'left', beside the title slot. */
  searchAlign?: 'left' | 'right'
  onSearchChange?: (query: string) => void
  /** Seeds the search box, e.g. from `?q=` in the URL. Read once on mount; not reported back then. */
  initialSearch?: string
}

