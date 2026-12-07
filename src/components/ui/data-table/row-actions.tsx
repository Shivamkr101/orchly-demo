'use client'
import { ChevronDownIcon } from '@heroicons/react/16/solid'
import { useState } from 'react'
import { CreditCost } from '@/components/ui/credit-cost'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { SelectionBar } from '@/components/ui/selection-bar'
import { menuLabel } from '@/components/ui/menu-styles'
import { type RowAction } from './types'
/**
 * Bulk-actions button for the selected rows: the pink affirmative button at the end of the toolbar,
 * with a caret and a menu of actions. Exported so a page that renders the toolbar itself (see
 * onTableReady) can place it beside its own controls.
 *
 * The count is on the button because the checkboxes may be scrolled out of view by the time you
 * reach for the menu, and "Actions" alone doesn't say how much is about to happen.
 */
/**
 * Runs a bulk action, asking first when the action says to.
 *
 * Shared by both action surfaces so the confirmation is identical whichever one a page uses, and so
 * adding `confirm` to an action is enough: neither surface has to know about dialogs.
 */
function useRowActionRunner<T>(rows: T[], onDone?: () => void) {
  const [busy, setBusy] = useState(false)
  const confirm = useConfirm()

  const exec = async (action: RowAction<T>) => {
    setBusy(true)
    try {
      await action.onSelect(rows)
      onDone?.()
    } finally {
      setBusy(false)
    }
  }

  const noun = rows.length === 1 ? 'item' : 'items'
  const text = (v: string | ((r: T[]) => string) | undefined, fallback: string) =>
    typeof v === 'function' ? v(rows) : v ?? fallback

  const run = async (action: RowAction<T>) => {
    if (action.confirm) {
      const cfg = action.confirm === true ? {} : action.confirm
      const ok = await confirm({
        title: text(cfg.title, `${action.label} ${rows.length} ${noun}?`),
        description: text(
          cfg.description,
          action.destructive
            ? `This permanently removes ${rows.length} ${noun} and can't be undone.`
            : `This applies to ${rows.length} selected ${noun}.`,
        ),
        action: cfg.confirmLabel ?? action.label,
        destructive: !!action.destructive,
      })
      if (!ok) return
    }
    await exec(action)
  }

  return { run, busy }
}

export function RowActionsButton<T>({
  label = 'Actions', actions, rows, onDone,
}: { label?: string; actions: RowAction<T>[]; rows: T[]; onDone?: () => void }) {
  const { run, busy } = useRowActionRunner(rows, onDone)

  const none = rows.length === 0

  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* Always present and always clickable, even with nothing selected: the button is how people
            learn the table has bulk actions at all, and both hiding it and greying it out hide the
            answer to "what can I do here?" behind a selection you have no reason to make yet. The
            menu opens and shows the actions; they only become runnable once rows are picked. */}
        <Button
          disabled={busy}
          title={none ? 'Select rows to act on them' : undefined}
          // The primary button: acting on what you have selected IS the affirmative action on a table.
          // Same md size as Columns and Export beside it.
        >
          {label}
          {/* Reads against the solid fill. */}
          {!none && <span className="rounded-md bg-background/20 px-1.5 text-xs tabular-nums">{rows.length}</span>}
          <ChevronDownIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {/* Says why the entries are inert, rather than leaving a menu of dead items unexplained. */}
        {none && <div className={menuLabel}>Select rows to act on them</div>}
        {actions.filter((action) => none || !action.hidden?.(rows)).map((action) => {
          const Icon = action.icon
          return (
            <DropdownMenuItem
              key={action.label}
              /*
               * Inert with an empty selection. An action that runs on no rows is at best a no-op and
               * at worst wrong: the documents Delete would open a "delete 0 documents" confirmation,
               * since an empty array is still truthy.
               */
              disabled={none || action.disabled?.(rows)}
              onSelect={() => void run(action)}
              destructive={action.destructive}
            >
              {Icon && <Icon />}
              {action.label}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  )
}

/**
 * Bulk actions as a floating bar over the bottom of the screen, instead of a menu above the table.
 *
 * The toolbar button is a dropdown because the toolbar has room for one control and no more. This
 * has the width of the screen, so the actions can just BE there: visible, one click each, no menu
 * to open and no guessing what is inside it.
 *
 * Floating and centred rather than docked to the table. Docked, it was a strip welded to the
 * table's bottom edge that read as more table chrome, and on a long list it sat below the fold
 * while you were selecting rows near the top. Detached, it stays in view, and reads as a thing that
 * appeared BECAUSE you selected something. Same treatment Tables uses for its own selection
 * bar, so the two are one control with one look rather than two designs for the same idea.
 *
 * It exists only while something is selected. An empty selection has nothing to act on.
 *
 * Use it INSTEAD of a per-row actions column when the actions are the same for every row: a column
 * repeats the same buttons down the page and costs width on every screen, where this costs nothing
 * until it is needed.
 */

export function RowActionsBar<T>({
  actions, rows, onDone, onClear,
}: {
  actions: RowAction<T>[]
  rows: T[]
  /** Ran successfully. Usually clears the selection. */
  onDone?: () => void
  /** Dismiss without acting. */
  onClear?: () => void
}) {
  const { run, busy } = useRowActionRunner(rows, onDone)
  if (rows.length === 0) return null

  return (
    <SelectionBar label={`${rows.length} ${rows.length === 1 ? 'row' : 'rows'} selected`} onClear={onClear}>
      {actions.filter((action) => !action.hidden?.(rows)).map((action) => {
        const Icon = action.icon
        const cost = action.cost?.(rows)
        return (
          <Button
            key={action.label}
            variant={action.decision === 'approve' ? 'approve'
              : action.decision === 'reject' ? 'destructive-secondary'
              : action.destructive ? 'destructive' : 'secondary'}
            size="sm"
            disabled={busy || action.disabled?.(rows)}
            onClick={() => void run(action)}
          >
            {Icon && <Icon />}
            {action.label}
            {cost ? <CreditCost credits={cost} variant={action.enrich ? 'spend' : undefined} hint={action.costHint?.(rows)} /> : null}
          </Button>
        )
      })}
    </SelectionBar>
  )
}

