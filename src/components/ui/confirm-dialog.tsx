'use client'

/**
 * One confirmation for the whole app, called like the browser's confirm():
 * `if (await confirm({ title: 'Delete this item?', action: 'Delete' })) remove()`.
 * Mounted once in Providers. Destructive by default; pass destructive: false for a plain yes/no.
 * Sits above every dialog, so it works from inside one.
 */
import * as React from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

export interface ConfirmOptions {
  title: string
  description?: React.ReactNode
  /** Label of the confirming button. Default "Delete". */
  action?: string
  cancel?: string
  destructive?: boolean
}

type Confirm = (options: ConfirmOptions) => Promise<boolean>

const ConfirmContext = React.createContext<Confirm | null>(null)

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null)
  // Opened on the next tick: when called from a menu item, the menu finishes closing (and hands back
  // focus and pointer events) before the dialog takes them.
  const confirm = React.useCallback<Confirm>((options) => new Promise((resolve) => { setTimeout(() => setState({ options, resolve }), 0) }), [])
  const close = (ok: boolean) => {
    state?.resolve(ok)
    setState(null)
  }
  const o = state?.options
  const destructive = o?.destructive ?? true

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertDialog open={!!state} onOpenChange={(open) => { if (!open) close(false) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{o?.title}</AlertDialogTitle>
            {o?.description && <AlertDialogDescription>{o.description}</AlertDialogDescription>}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => close(false)}>{o?.cancel ?? 'Cancel'}</AlertDialogCancel>
            <AlertDialogAction onClick={() => close(true)} variant={destructive ? 'destructive' : 'default'}>
              {o?.action ?? 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConfirmContext.Provider>
  )
}

export function useConfirm(): Confirm {
  const confirm = React.useContext(ConfirmContext)
  if (!confirm) throw new Error('useConfirm needs ConfirmProvider (mounted in app/providers.tsx)')
  return confirm
}
