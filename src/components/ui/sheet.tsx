'use client'
import { XMarkIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import * as SheetPrimitive from '@radix-ui/react-dialog'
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
 * Sheet: the right-side drawer (app detail, record preview, settings panels). The Dialog surface
 * docked to the right edge, same header/body/footer (panel.tsx).
 *
 *   <Sheet>
 *     <SheetContent size="md">
 *       <SheetHeader><SheetTitle>…</SheetTitle></SheetHeader>
 *       <SheetBody>…</SheetBody>
 *       <SheetFooter>…</SheetFooter>
 *     </SheetContent>
 *   </Sheet>
 */

const Sheet = SheetPrimitive.Root
const SheetPortal = SheetPrimitive.Portal

const sheetContentVariants = cva(
  [
    surfaceClass,
    'fixed inset-y-2 right-2 z-50 w-[calc(100%-1rem)] overflow-hidden rounded-2xl',
    'data-[state=open]:animate-in data-[state=open]:slide-in-from-right-8 data-[state=open]:fade-in-0',
    'data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right-8 data-[state=closed]:fade-out-0 duration-200',
  ],
  {
    variants: {
      size: {
        sm: 'max-w-sm',
        md: 'max-w-xl',
        lg: 'max-w-3xl',
        xl: 'max-w-5xl',
        '2xl': 'max-w-7xl',
      },
      /* none: edge-to-edge content (an editor, a two-pane layout) that places its own padding. */
      padding: { default: '', none: 'gap-0 p-0' },
    },
    defaultVariants: { size: 'md', padding: 'default' },
  },
)

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetContentVariants> {
  hideCloseButton?: boolean
}

const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ className, size, padding, hideCloseButton = false, children, ...props }, ref) => (
  <SheetPortal>
    <SheetPrimitive.Overlay className={overlayClass} />
    <SheetPrimitive.Content
      ref={ref}
      data-slot="sheet-content"
      className={cn(sheetContentVariants({ size, padding }), className)}
      {...props}
    >
      {children}
      {!hideCloseButton && (
        <SheetPrimitive.Close className={closeButtonClass} aria-label="Close">
          <XMarkIcon />
        </SheetPrimitive.Close>
      )}
    </SheetPrimitive.Content>
  </SheetPortal>
))
SheetContent.displayName = SheetPrimitive.Content.displayName

const SheetHeader = PanelHeader
const SheetBody = PanelBody
const SheetFooter = PanelFooter

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title ref={ref} className={cn(panelTitleClass, className)} {...props} />
))
SheetTitle.displayName = SheetPrimitive.Title.displayName

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description ref={ref} className={cn(panelDescriptionClass, className)} {...props} />
))
SheetDescription.displayName = SheetPrimitive.Description.displayName

export {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
