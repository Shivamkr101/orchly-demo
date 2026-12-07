'use client';

/**
 * The shell every onboarding step renders in: a reading column with the progress on top and the
 * actions pinned at the bottom, and beside it OnboardingArt, showing the workspace assembling from
 * what has been entered. The art pane is hidden below `lg`: it is the explanation, not the task, and
 * a phone has no room to split.
 */

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { panelBodyClass } from '@/components/ui/panel';
import { cn } from '@/lib/utils';
import { OnboardingArt, type OnboardingArtContext } from './OnboardingArt';

/**
 * How far along, as one row of segments.
 *
 * A bar plus "Step 2 of 6" said the same thing twice and neither said which steps are behind you.
 * Segments do: filled is done, the current one is filled and wider, the rest are track. It also
 * scales to any number of steps without the label growing.
 *
 * It sits at the BOTTOM, opposite the actions. Above the title it was the first thing on the
 * screen, which put a progress meter in front of the question every step, and stacked a fourth
 * element into a header that already carried a title, a line of explanation and the form's first
 * control. Down here it is read when it is wanted: on the way to the button.
 */
function StepRail({ step, total }: { step: number; total: number }) {
  return (
    <div className="flex items-center gap-1.5" role="progressbar" aria-valuenow={step} aria-valuemin={1} aria-valuemax={total} aria-label={`Step ${step} of ${total}`}>
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          className={cn(
            'h-1 rounded-full transition-all duration-300',
            i + 1 === step ? 'w-6 bg-foreground' : i + 1 < step ? 'w-3 bg-foreground' : 'w-3 bg-track',
          )}
        />
      ))}
    </div>
  );
}

export function OnboardingFrame({
  step, total, stepKey, title, description, art, children, footerRight,
}: {
  step: number;
  total: number;
  /** Picks the illustration; the current step's `key`. */
  stepKey: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** null renders no illustration pane, and the reading column takes the whole dialog. */
  art: OnboardingArtContext | null;
  children: React.ReactNode;
  footerRight?: React.ReactNode;
}) {
  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent
        size="2xl"
        height="fill"
        bleed
        hideCloseButton
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        // The frame does not lay out its children, so this one says how the two panes divide.
        className="flex flex-row"
        // Radix wants a description or an explicit opt-out; every step here has one, but a step
        // added later without subtext would otherwise log a warning rather than just look plainer.
        aria-describedby={description ? undefined : ''}
      >
        {/* The reading column. Capped rather than flex-1: a form that grows to fill a 1152px dialog
            puts its labels a screen away from its inputs. 38rem, not less: these steps were built
            for a single 896px column, and at 30rem the competitors step pushed its Add button off
            the edge. It takes the larger half, since it holds the work and the panel explains it. */}
        {/* 32px of padding and 28px between the three bands, rather than 24 and 20: the header,
            the form and the actions were sitting close enough to read as one dense block at the top
            of the pane. */}
        <div className={cn('flex min-w-0 flex-1 flex-col gap-7 p-8', art && 'lg:max-w-[38rem]')}>
          {/* Radix's own Title and Description, not a bare h2: the dialog is labelled by them, and
              without a DialogTitle a screen reader announces this flow as an unnamed dialog. The
              class is the only thing that differs from a standard dialog header, because this
              title is the first thing on the screen rather than a label on a panel. */}
          <div className="flex shrink-0 flex-col gap-2">
            <DialogTitle className="heading-page">{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </div>

          {/* The step's own content, unchanged. Scrolls edge to edge inside the column's padding,
              the same way DialogBody does, so a long step behaves as it always did. */}
          <div className={cn(panelBodyClass, '-mx-8 px-8')}>{children}</div>

          <div className="flex shrink-0 items-center justify-between gap-4">
            <StepRail step={step} total={total} />
            {footerRight && <div className="flex items-center gap-2.5">{footerRight}</div>}
          </div>
        </div>

        {art && (
          <div className="hidden min-w-0 flex-1 border-l border-border lg:block">
            <OnboardingArt stepKey={stepKey} ctx={art} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
