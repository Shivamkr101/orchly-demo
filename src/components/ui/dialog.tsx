'use client'
import { XMarkIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'
import {
  PanelBody,
  PanelFooter,
  PanelHeader,
  closeButtonClass,
  overlayClass,
  panelDescriptionClass,
  panelTitleClass,
  surfaceClass,
} from '@/components/ui/panel'

/*
 * Dialog. Spec: docs/platform/ui-conventions.md.
 *
 * A white card (radius 24) over a flat dim scrim (no blur). Header, body and footer come from panel.tsx.
 *
 *   <Dialog>
 *     <DialogContent size="md">
 *       <DialogHeader><DialogTitle>…</DialogTitle><DialogDescription>…</DialogDescription></DialogHeader>
 *       <DialogBody>…</DialogBody>
 *       <DialogFooter><Button variant="secondary">Cancel</Button><Button>Save</Button></DialogFooter>
 *     </DialogContent>
 *   </Dialog>
 */

const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger
const DialogPortal = DialogPrimitive.Portal

const dialogContentVariants = cva(
  [
    surfaceClass,
    'fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-4rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-3xl',
    'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
    'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 duration-200',
  ],
  {
    variants: {
      size: {
        sm: 'max-w-md',
        md: 'max-w-lg',
        lg: 'max-w-2xl',
        xl: 'max-w-4xl',
        '2xl': 'max-w-6xl',
      },
      /* fill: a fixed tall frame for multi-step flows, so the dialog does not resize per step. */
      height: {
        auto: '',
        fill: 'h-[min(85dvh,56rem)]',
      },
      /*
       * The content owns its own padding and spacing instead of the frame.
       *
       * For a dialog that is not one column of stacked sections: a two-pane flow where one half is
       * a full-bleed illustration, which cannot be inset by 20px and cannot sit in a 20px-gapped
       * column. It is the one case the standard anatomy does not describe, so it is a named
       * variant rather than four utility overrides copied onto the element each time.
       */
      bleed: {
        true: 'gap-0 overflow-hidden p-0',
        false: '',
      },
    },
    defaultVariants: { size: 'md', height: 'auto', bleed: false },
  },
)

interface DialogContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>,
    VariantProps<typeof dialogContentVariants> {
  hideCloseButton?: boolean
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(({ className, size, height, bleed, hideCloseButton = false, children, ...props }, ref) => (
  <DialogPortal>
    <DialogPrimitive.Overlay className={overlayClass} />
    <DialogPrimitive.Content
      ref={ref}
      data-slot="dialog-content"
      className={cn(dialogContentVariants({ size, height, bleed }), className)}
      {...props}
    >
      {children}
      {!hideCloseButton && (
        <DialogPrimitive.Close className={closeButtonClass} aria-label="Close">
          <XMarkIcon />
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPortal>
))
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = PanelHeader
const DialogBody = PanelBody
const DialogFooter = PanelFooter

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn(panelTitleClass, className)} {...props} />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn(panelDescriptionClass, className)} {...props} />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
