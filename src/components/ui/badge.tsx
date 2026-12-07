import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'

import { XMarkIcon } from '@heroicons/react/20/solid'

import { cn } from '@/lib/utils'

/*
 * Badges, tags, counts and status pills: one component. Spec §6.6.
 *
 *   tone     the colour, from the tone palette (gray by default)
 *   variant  default: tinted fill + 1px ring (tags, statuses)
 *            outline: white with a ring (neutral labels on tinted surfaces)
 *            solid:   the tone's solid colour, white text (notification counts)
 *            inverse: black with white text, ignores tone (ribbons: Most popular, Current plan)
 *   size     sm 16px / md 20px (12px text) · lg 22px (14px text, the Attio tag)
 */
const badgeVariants = cva(
  'inline-flex max-w-full shrink-0 items-center gap-1 truncate font-ui whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-tone text-tone-fg inset-ring inset-ring-tone-ring',
        outline: 'bg-background text-tone-fg inset-ring inset-ring-border-strong',
        solid: 'bg-tone-solid text-primary-foreground',
        inverse: 'bg-inverse text-inverse-foreground',
        /* The sidebar's grey with a hairline: an applied filter or another removable token. */
        subtle: 'bg-subtle text-foreground inset-ring inset-ring-input',
      },
      tone: {
        gray: 'tone-gray',
        red: 'tone-red',
        orange: 'tone-orange',
        amber: 'tone-amber',
        yellow: 'tone-yellow',
        lime: 'tone-lime',
        green: 'tone-green',
        cyan: 'tone-cyan',
        blue: 'tone-blue',
        purple: 'tone-purple',
        magenta: 'tone-magenta',
        pink: 'tone-pink',
        brand: 'tone-brand',
      },
      size: {
        sm: 'h-4 rounded-badge px-1 text-xs',
        md: 'h-5 rounded-badge px-1.5 text-xs',
        lg: 'h-5.5 rounded-badge px-1 text-sm',
        /* Control height, for tokens that sit in a toolbar row (applied filters). */
        xl: 'h-7 gap-1.5 rounded-field px-2.5 text-xm',
      },
    },
    defaultVariants: { variant: 'default', tone: 'gray', size: 'md' },
  },
)

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>['tone']>

interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  /** Shows a remove (x) button at the end; `removeLabel` names it for screen readers. */
  onRemove?: () => void
  removeLabel?: string
}

function Badge({ className, variant, tone, size, onRemove, removeLabel = 'Remove', children, ...props }: BadgeProps) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant, tone, size }), onRemove && (size === 'xl' ? 'pr-1.5' : 'pr-0.5'), className)} {...props}>
      {children}
      {onRemove && (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          className="-my-px inline-flex size-3.5 items-center justify-center rounded-sm opacity-60 transition-opacity hover:bg-pressed hover:opacity-100"
        >
          <XMarkIcon className="size-3!" />
        </button>
      )}
    </span>
  )
}

export { Badge }
