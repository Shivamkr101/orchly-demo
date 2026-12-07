'use client'

import * as React from 'react'
import * as TabsPrimitive from '@radix-ui/react-tabs'

import { cva } from 'class-variance-authority'

import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { segmentedItem, segmentedTrackClass } from '@/components/ui/segmented'

/*
 * Tabs: the one tab component. Two looks, chosen on TabsList and passed to its triggers:
 *
 *   primary    (default) the page's main views: a full-width bar with a hairline rule, grey text
 *              and icon, the active tab black with a 2px black underline on the rule.
 *   secondary  views inside a view (a settings page under its own top tabs, a drawer, a card, a
 *              chart): the segmented look from ui/segmented, the same as the sidebar's
 *              Browse / Agent switch.
 *
 * Triggers can be text, icon and text, or icon only (no children; pass aria-label). Counts work
 * the same in both. Callers pass layout only; the look changes here and nowhere else.
 *
 *   <Tabs value={tab} onValueChange={setTab}>
 *     <TabsList actions={<Filters />}>
 *       <TabsTrigger value="overview" icon={SparklesIcon}>Overview</TabsTrigger>
 *     </TabsList>
 *     <TabsContent value="overview">…</TabsContent>
 *   </Tabs>
 *
 *   <TabsList variant="secondary">…</TabsList>
 *
 * A value picker (not a switch between views) is SegmentedControl, not this.
 */
const Tabs = TabsPrimitive.Root

type TabsVariant = 'primary' | 'secondary'
const TabsVariantContext = React.createContext<TabsVariant>('primary')

const listVariants = cva('flex items-center justify-between gap-4', {
  variants: {
    variant: {
      // The rule is an inset shadow, not a border: the active tab's 2px underline paints over it
      // without a negative margin, which the list's overflow would clip to 1px.
      primary: 'shadow-[inset_0_-1px_0_var(--color-border)]',
      secondary: '',
    },
    gutter: { none: 'px-0', md: 'px-4', page: 'px-gutter' },
  },
})

const innerListVariants = cva('flex min-w-0 overflow-x-auto scrollbar-none', {
  variants: {
    variant: {
      primary: 'h-11 items-stretch gap-5',
      secondary: segmentedTrackClass,
    },
  },
})

const primaryTrigger = [
  'inline-flex shrink-0 items-center gap-2 text-sm font-ui whitespace-nowrap',
  'text-foreground-secondary transition-[color] duration-150 hover:text-foreground',
  '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-foreground-tertiary hover:[&_svg]:text-foreground',
  'border-b-2 border-transparent data-[state=active]:border-foreground',
  'data-[state=active]:text-foreground data-[state=active]:[&_svg]:text-foreground',
  'disabled:pointer-events-none disabled:opacity-50',
]
const triggerClass = (variant: TabsVariant) => (variant === 'primary' ? cn(primaryTrigger) : segmentedItem({ size: 'md' }))

interface TabsListProps extends React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> {
  /** primary: the page's main tab bar. secondary: pill tabs for views inside a view. */
  variant?: TabsVariant
  /** Controls on the right of the bar, e.g. filters for the active tab. */
  actions?: React.ReactNode
  /** Side padding, to line the tabs up with what is below them. Primary defaults to md, secondary to none. */
  gutter?: 'none' | 'md' | 'page'
  /**
   * The tabs share the full width, one equal column each.
   *
   * For a narrow column, a side panel or a drawer, where tabs sized to their own words leave a
   * ragged gap at the end of the track and read as a row of buttons that happens to be tabs. It is
   * only right when the set is small and fixed; a scrolling row of many tabs still wants its
   * natural widths.
   */
  fill?: boolean
}

const TabsList = React.forwardRef<React.ElementRef<typeof TabsPrimitive.List>, TabsListProps>(
  ({ className, variant = 'primary', actions, gutter, fill, ...props }, ref) => (
    <TabsVariantContext.Provider value={variant}>
      <div className={cn(listVariants({ variant, gutter: gutter ?? (variant === 'primary' ? 'page' : 'none') }), fill && 'w-full', className)}>
        {/* flex-1 on the children rather than a prop on every trigger: a tab should not have to
            know whether the list it is in fills its container. */}
        <TabsPrimitive.List ref={ref} className={cn(innerListVariants({ variant }), fill && 'w-full [&>*]:flex-1')} {...props} />
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </TabsVariantContext.Provider>
  ),
)
TabsList.displayName = TabsPrimitive.List.displayName

interface TabsTriggerProps extends Omit<React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>, 'className'> {
  icon?: React.ComponentType<{ className?: string }>
  /** A count shown after the label. Omit for none; 0 is shown. */
  count?: number
}

/* No className: a tab looks the same everywhere. Its look comes from the TabsList variant. */
const TabsTrigger = React.forwardRef<React.ElementRef<typeof TabsPrimitive.Trigger>, TabsTriggerProps>(
  ({ icon: Icon, count, children, ...props }, ref) => {
    const variant = React.useContext(TabsVariantContext)
    return (
      <TabsPrimitive.Trigger ref={ref} className={triggerClass(variant)} {...props}>
        {Icon && <Icon />}
        {children != null && <span>{children}</span>}
        {count !== undefined && <Badge size="sm">{count.toLocaleString()}</Badge>}
      </TabsPrimitive.Trigger>
    )
  },
)
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content ref={ref} className={cn('outline-none', className)} {...props} />
))
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent }
