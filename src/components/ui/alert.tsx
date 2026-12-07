import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

/*
 * Callout: an inline notice inside a page or panel. Neutral by default; tones for warnings,
 * errors and confirmations. Spec §6.12.
 *
 *   <Alert tone="warning"><TriangleAlert /><AlertTitle>…</AlertTitle><AlertDescription>…</AlertDescription></Alert>
 */
const alertVariants = cva(
  [
    'relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-xl px-3 py-2 text-sm',
    'has-[>svg]:grid-cols-[20px_1fr] has-[>svg]:gap-x-2 [&>svg]:size-4 [&>svg]:translate-y-0.5',
  ],
  {
    variants: {
      tone: {
        neutral: 'tone-gray bg-muted text-tone-fg inset-ring inset-ring-border [&>svg]:text-foreground-secondary',
        info: 'tone-blue bg-tone text-tone-fg inset-ring inset-ring-tone-ring',
        success: 'tone-green bg-tone text-tone-fg inset-ring inset-ring-tone-ring',
        warning: 'tone-amber bg-tone text-tone-fg inset-ring inset-ring-tone-ring',
        danger: 'tone-red bg-tone text-tone-fg inset-ring inset-ring-tone-ring',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
)

const Alert = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants> & { variant?: 'default' | 'destructive' }
>(({ className, tone, variant, ...props }, ref) => (
  <div
    ref={ref}
    role="alert"
    className={cn(alertVariants({ tone: tone ?? (variant === 'destructive' ? 'danger' : 'neutral') }), className)}
    {...props}
  />
))
Alert.displayName = 'Alert'

const AlertTitle = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('col-start-2 font-medium', className)} {...props} />
  ),
)
AlertTitle.displayName = 'AlertTitle'

const AlertDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('col-start-2 text-sm opacity-90', className)} {...props} />
  ),
)
AlertDescription.displayName = 'AlertDescription'

export { Alert, AlertTitle, AlertDescription }
