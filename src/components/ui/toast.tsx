'use client'
import { CheckCircleIcon, ExclamationCircleIcon, ExclamationTriangleIcon, InformationCircleIcon } from '@heroicons/react/20/solid'

import { Toaster as Sonner, toast } from 'sonner'

import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { popoverSurface } from '@/components/ui/menu-styles'

/*
 * Toasts (Sonner). Bottom-right, 360px, on the solid popover surface. A status toast leads with a
 * 20px solid glyph in its tone's colour, the title in ui weight and the detail under it in grey.
 * Every toast in the app looks like this; callers pass words, never classes.
 *
 *   toast('Saved')
 *   toast.success('Invite sent', { description: 'They will get an email.' })
 *   toast.error('Could not save', { description: error.message })
 *   toast.loading('Publishing…')
 *
 * <Toaster /> is mounted once in app/providers.tsx.
 */

const glyph = 'size-5 text-tone-solid'

function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      gap={8}
      offset={20}
      icons={{
        success: <CheckCircleIcon className={cn('tone-green', glyph)} />,
        error: <ExclamationCircleIcon className={cn('tone-red', glyph)} />,
        warning: <ExclamationTriangleIcon className={cn('tone-amber', glyph)} />,
        info: <InformationCircleIcon className={cn('tone-blue', glyph)} />,
        loading: <Spinner className="size-5 text-foreground-secondary" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: cn(popoverSurface, 'flex w-90 items-start gap-3 rounded-2xl px-4 py-3.5 text-sm'),
          icon: 'flex size-5 shrink-0 items-center justify-center',
          content: 'flex min-w-0 flex-1 flex-col gap-0.5',
          title: 'text-sm font-medium text-foreground',
          description: 'text-sm text-foreground-secondary',
          actionButton: cn(buttonVariants({ size: 'sm' }), 'shrink-0 self-center'),
          cancelButton: cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'shrink-0 self-center'),
          closeButton: 'text-foreground-secondary',
        },
      }}
    />
  )
}

export { Toaster, toast }
