'use client';
import { BanknotesIcon } from '@heroicons/react/24/outline'

import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/**
 * What an action will cost, shown before it is clicked.
 *
 * The reason this exists as a shared component rather than a number typed into each button: a price
 * a person only discovers from their balance afterwards is a price they cannot decide against. Every
 * tool that bills by credit puts the figure on the control itself, and the ones that do not get
 * support tickets asking where the credits went.
 *
 * A small gray badge, per the house rule that icons carry no colour of their own: the number is the
 * information, and dressing it in gold would make a routine 25 read as a warning. `variant="spend"`
 * is the white outline badge, for a button whose own fill would swallow a gray chip.
 */
export function CreditCost({
  credits,
  /** Overrides the default sentence. Keep it to one line: this is a tooltip, not documentation. */
  hint,
  /** Rendered when the cost is conditional, e.g. "only when a contact is found". */
  condition,
  variant = 'neutral',
  /**
   * Render the chip WITHOUT its own tooltip.
   *
   * For controls that already sit inside one. A tooltip nested in a tooltip fights its parent for
   * the hover and usually loses, so the row-level Enrich button (wrapped in a Hint that already
   * explains the charge) takes the number and leaves the explaining to the Hint.
   */
  bare = false,
  className,
}: {
  credits: number;
  hint?: string;
  condition?: string;
  variant?: 'neutral' | 'spend';
  bare?: boolean;
  className?: string;
}) {
  const label = `${credits.toLocaleString()} ${credits === 1 ? 'credit' : 'credits'}`;

  const chip = (
    <Badge
      size="sm"
      variant={variant === 'spend' ? 'outline' : 'default'}
      className={cn('tabular-nums', className)}
    >
      <BanknotesIcon aria-hidden />
      {credits.toLocaleString()}
    </Badge>
  );

  if (bare) return chip;

  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        {/*
          * A span, not a button. The cost is a label on the control beside it: making it focusable
          * would put a stop in the tab order that does nothing when activated, and making it
          * clickable would imply it does something other than explain itself.
          */}
        <TooltipTrigger asChild>{chip}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-60">
          {hint ?? `Costs ${label}.`}
          {condition ? ` ${condition}` : ''}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
