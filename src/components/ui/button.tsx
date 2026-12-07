import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'
import { Spinner } from '@/components/ui/spinner'

/*
 * One button for the whole app. Spec: docs/platform/ui-conventions.md.
 *
 * Primary is raised brand pink (the glassy material in styles/brand.css), destructive is raised red,
 * secondary is quiet white with a 1px inset ring and a whisper of lift, ghost is text only.
 *
 * Sizes: xs 24 (inline, in rows), sm 32 (header and toolbars), md 36 (default: forms, dialogs,
 * settings), lg 40 (filter bars, primary calls to action). Icon-only sizes match them.
 */
const buttonVariants = cva(
  [
    'relative inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap',
    'font-medium select-none',
    'transition-[background-color,color,box-shadow] duration-75',
    'disabled:pointer-events-none disabled:opacity-50',
    /*
     * Icons are sized by the control, not by whatever they happen to be.
     *
     * `:is(svg, img)` and not `svg`, because a provider's mark is often a PNG: DataForSEO ships a
     * 512px square and DeepSeek a 128px one, and an <img> that no rule reaches renders at its own
     * size. A 512px logo in a 32px button is not a small mistake, and it is invisible in review
     * because every logo that happens to be an SVG looks right.
     *
     * object-contain with it, so a mark that is not square letterboxes into the icon box instead of
     * stretching to fill it.
     */
    '[&_:is(svg,img)]:pointer-events-none [&_:is(svg,img)]:size-4.5 [&_:is(svg,img)]:shrink-0 [&_img]:object-contain',
  ],
  {
    variants: {
      variant: {
        /* Raised (glassy) pink: gradient fill, white bevel on the top edge, a lift beneath, and a
           press that goes down. The material lives in styles/brand.css. */
        default: 'raised raised-primary raised-press',
        /* Quiet: white with a hairline ring and a whisper of lift. aria-pressed reads "on" (black ring). */
        secondary: 'quiet quiet-press',
        /* Secondary until hovered, then red: remove, disconnect, dismiss in a row of quiet actions. */
        'destructive-secondary': [
          'bg-background text-foreground inset-ring inset-ring-input',
          'hover:bg-tone hover:text-tone-fg hover:inset-ring-tone-ring tone-red active:bg-tone-ring',
        ],
        ghost: [
          'text-foreground-secondary hover:bg-selected hover:text-foreground active:bg-pressed',
          'data-[state=open]:bg-pressed data-[state=open]:text-foreground',
          'aria-pressed:bg-pressed aria-pressed:text-foreground',
        ],
        dashed: [
          'text-foreground-secondary outline-1 -outline-offset-1 outline-dashed outline-border-emphasis',
          'hover:bg-hover hover:text-foreground',
        ],
        destructive: 'raised raised-destructive raised-press',
        /* A decision: approve is the green yes; its no is destructive-secondary (or -ghost as an icon). */
        approve: 'bg-approve text-primary-foreground hover:bg-approve-hover active:bg-approve-hover',
        /* Orchly writes it for you (Draft with AI, Write the email): gradient words, a gradient edge
           and a pink icon, from the brand tokens. For AI generation only, one per surface. */
        ai: 'edge-gradient-brand text-gradient-brand bg-background [&_svg]:text-brand hover:shadow-control active:shadow-none',
        /* Ghost until hovered, then light red: reject or remove as an icon in a dense row. */
        'destructive-ghost': 'text-foreground-secondary hover:bg-tone hover:text-tone-fg tone-red active:bg-tone-ring',
        /* Connect a missing data source, where its numbers would be: light blue, small, never the page's primary. */
        connect: 'tone-blue bg-tone text-tone-fg hover:bg-tone-ring active:bg-tone-ring',
        link: 'text-interactive underline decoration-border-emphasis underline-offset-2 hover:decoration-current',
      },
      size: {
        xs: 'h-6 rounded-md px-1.5 text-xs [&_:is(svg,img)]:size-3.5',
        sm: 'h-8 rounded-field px-2.5 text-xm has-[>svg:first-child]:pl-2 [&_:is(svg,img)]:size-4',
        md: 'h-9 rounded-field px-3 text-sm has-[>svg:first-child]:pl-2.5',
        lg: 'h-10 rounded-field px-4 text-sm has-[>svg:first-child]:pl-3',
        'icon-xs': 'size-6 rounded-md [&_:is(svg,img)]:size-3.5',
        'icon-sm': 'size-7 rounded-lg [&_:is(svg,img)]:size-4',
        icon: 'size-8 rounded-field',
        'icon-lg': 'size-9 rounded-field',
      },
    },
    compoundVariants: [{ variant: 'link', className: 'h-auto px-0' }],
    defaultVariants: { variant: 'default', size: 'md' },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  /** Disables the button and shows a spinner in the label's colour before the children. */
  loading?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    return (
      <Comp
        ref={ref}
        data-slot="button"
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {loading && !asChild ? (
          <>
            <Spinner className="text-current" />
            {children}
          </>
        ) : (
          children
        )}
      </Comp>
    )
  },
)
Button.displayName = 'Button'

export { Button, buttonVariants }
