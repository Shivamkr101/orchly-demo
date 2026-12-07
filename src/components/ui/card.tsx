import * as React from 'react'

import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'

import { type IconComponent } from '@/components/icons'
import { infoTip } from '@/components/ui/info-tip'
import { cn } from '@/lib/utils'

/*
 * A white surface with a hairline ring and radius 12, 20px inside. Callers set layout only.
 *
 *   <Card>
 *     <CardHeader actions={…}><CardTitle info="…">…</CardTitle><CardDescription>…</CardDescription></CardHeader>
 *     <CardContent>…</CardContent>
 *     <CardFooter>…</CardFooter>
 *   </Card>
 */
const cardVariants = cva('bg-card text-card-foreground', {
  variants: {
    /* raised: a standalone surface on an empty page (sign-in, consent), with the dialog elevation. */
    variant: {
      /* A real border, not an inset ring: a filled child (a table header, a selected row or stat)
         would paint over an inset ring and the card would lose its edge there. */
      default: 'rounded-xl border border-input',
      raised: 'rounded-3xl shadow-dialog',
    },
    /* For cards without CardHeader/CardContent: sm 12px (compact tiles), md 20px. */
    padding: { none: '', sm: 'p-3', md: 'p-card' },
    /* A card you click: the ring darkens on hover; `data-selected` gives it the chosen black ring. */
    interactive: {
      true: 'cursor-pointer transition-[border-color,background-color] duration-150 hover:border-border-emphasis data-[selected=true]:bg-hover data-[selected=true]:border-foreground',
      false: '',
    },
  },
  defaultVariants: { variant: 'default', padding: 'none', interactive: false },
})

/* asChild: render as the child element (a button or link) so a clickable card has real semantics. */
const Card = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof cardVariants> & { asChild?: boolean }
>(({ className, variant, padding, interactive, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : 'div'
  return (
  <Comp
    ref={ref}
    // Marks the card as something the chat's "select from screen" picker can hand to the agent.
    data-agent-widget=""
    className={cn(cardVariants({ variant, padding, interactive }), 'text-left', className)}
    {...props}
  />
  )
})
Card.displayName = 'Card'

/**
 * Set by a `bar` header so CardTitle inside it knows to set itself as a caption rather than as a
 * heading. Context, not a prop on both, because the two always go together: a grey bar with a
 * 16px black title in it is the pairing this exists to stop anyone assembling by hand.
 */
const CardBarContext = React.createContext(false)

/*
 * `actions` sits on the right of the title block: a menu, a toggle, a link. `divided` draws a rule
 * under the header with the body flush against it, for a table, stat row or list that runs edge to
 * edge.
 *
 * `bar` is the header as a filled strip: grey, tighter, ruled underneath, with its title set small
 * and grey (see CardBarContext). It is for a card that IS its content, a queue, a stat row, a list
 * of agents, where the title is not announcing a passage of text but labelling a container and
 * holding its one control. A black 16px heading over those reads as a page section that happens to
 * be in a box; the strip reads as the lid of the box, which is what it is.
 */
const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { actions?: React.ReactNode; divided?: boolean; tight?: boolean; bar?: boolean }
>(({ className, actions, divided, tight, bar, children, ...props }, ref) => {
  const pad = bar ? 'gap-3 border-b border-border bg-subtle px-4 py-2' : 'px-5 pt-4 pb-3'
  const body = actions ? (
    <div
      ref={ref}
      className={cn('flex justify-between', bar ? 'items-center' : 'items-start gap-3', pad, !tight && !bar && 'flex-wrap', divided && 'border-b border-border', className)}
      {...props}
    >
      {/* The title keeps at least 10rem; when the actions do not fit beside it they wrap below.
          `tight` is for a narrow column widget, and `bar` is always one line: the title truncates
          instead, so its controls stay beside it however narrow the card gets. */}
      <div className={cn('flex flex-1 flex-col gap-1', tight || bar ? 'min-w-0' : 'min-w-40')}>{children}</div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
    </div>
  ) : (
    <div ref={ref} className={cn('flex flex-col gap-1', pad, divided && 'border-b border-border', className)} {...props}>
      {children}
    </div>
  )
  return bar ? <CardBarContext.Provider value>{body}</CardBarContext.Provider> : body
})
CardHeader.displayName = 'CardHeader'

/*
 * `icon` leads the title in the neutral icon colour. `media` is for a picture rather than an icon: a
 * brand favicon or avatar, which sits on the same line and never breaks the title across lines.
 * `info` sets an (i) beside it: the tooltip body, or an <InfoTip> when it carries a formula or a
 * note. `badge` follows: a count, a status.
 *
 * The title is one line: it truncates rather than wrapping, so a long brand name ellipses and the
 * whole string stays available through `title`.
 */
const CardTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement> & {
    icon?: IconComponent
    /** A favicon, logo or avatar before the title. */
    media?: React.ReactNode
    info?: React.ReactNode
    badge?: React.ReactNode
  }
>(({ className, icon: Icon, media, info, badge, children, ...props }, ref) => {
  const tip = infoTip(info)
  /* In a bar the title is a caption on the container: a step down in size, the weight the rest of
     the chrome uses, and grey, so the content inside the card is the loudest thing in it. */
  const bar = React.useContext(CardBarContext)
  const heading = bar ? 'text-xm font-ui text-foreground-secondary' : 'heading-section'
  if (!Icon && !media && !tip && !badge) return <h3 ref={ref} className={cn(heading, 'truncate', className)} {...props}>{children}</h3>
  return (
    <div className={cn('flex min-w-0 items-center gap-1.5', className)}>
      {Icon && <Icon className={cn('shrink-0 text-foreground-secondary', bar ? 'size-4' : 'size-4.5')} />}
      {media && <span className="flex shrink-0 items-center [&_img]:rounded-sm">{media}</span>}
      <h3 ref={ref} className={cn('min-w-0 truncate', heading)} {...props}>{children}</h3>
      {tip}
      {badge}
    </div>
  )
})
CardTitle.displayName = 'CardTitle'

const CardDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => (
    <p ref={ref} className={cn('text-sm text-foreground-secondary', className)} {...props} />
  ),
)
CardDescription.displayName = 'CardDescription'

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  // first:pt-5: a card with no header still gets its top padding.
  ({ className, ...props }, ref) => <div ref={ref} className={cn('px-5 pb-5 first:pt-5', className)} {...props} />,
)
CardContent.displayName = 'CardContent'

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex items-center gap-2 border-t border-border px-5 py-3', className)} {...props} />
  ),
)
CardFooter.displayName = 'CardFooter'

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent }
