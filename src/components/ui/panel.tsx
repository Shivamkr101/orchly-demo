import * as React from 'react'

import { cn } from '@/lib/utils'

/*
 * The anatomy every modal surface shares: Dialog, AlertDialog (useConfirm), Sheet and the command
 * palette. Spec: docs/platform/ui-conventions.md.
 *
 *   scrim     a flat 20% black dim (no blur); the page stays readable behind it
 *   surface   white, 20px padding, 20px between header, body and footer, layered shadow
 *   header    18px semibold title, 14px secondary description 6px below
 *   body      scrolls edge to edge inside the padding
 *   footer    right-aligned actions, 10px apart, no rule
 *
 * Dialog, AlertDialog and Sheet import these, so there is exactly one implementation.
 */

export const overlayClass = cn(
  'fixed inset-0 z-50 bg-scrim',
  'data-[state=open]:animate-in data-[state=open]:fade-in-0',
  'data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
)
export const surfaceClass = 'flex flex-col gap-5 bg-background p-5 text-foreground shadow-dialog outline-none'
export const closeButtonClass = cn(
  'absolute top-4 right-4 inline-flex size-7 items-center justify-center rounded-lg',
  'text-foreground-secondary transition-colors hover:bg-selected hover:text-foreground [&_svg]:size-4.5',
)

const panelHeaderClass = 'flex shrink-0 flex-col gap-1.5 pr-8'
export const panelTitleClass = 'text-lg text-foreground'
export const panelDescriptionClass = 'text-sm text-foreground-secondary'
export const panelBodyClass = '-mx-5 min-h-0 flex-1 overflow-y-auto px-5'
const panelFooterClass = 'flex shrink-0 items-center justify-end gap-2.5'

export const PanelHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} data-slot="panel-header" className={cn(panelHeaderClass, className)} {...props} />
  ),
)
PanelHeader.displayName = 'PanelHeader'

export const PanelBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} data-slot="panel-body" className={cn(panelBodyClass, className)} {...props} />
  ),
)
PanelBody.displayName = 'PanelBody'

export const PanelFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} data-slot="panel-footer" className={cn(panelFooterClass, className)} {...props} />
  ),
)
PanelFooter.displayName = 'PanelFooter'
