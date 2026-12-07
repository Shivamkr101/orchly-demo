import * as React from 'react'
import type { IconComponent } from '@/components/icons'
import type { BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import { AuthShowcase } from './AuthShowcase'

/*
 * The one shell for every signed-out page (sign in, sign up, password reset, email confirmation,
 * invitations): the product, blurred, behind everything, under a flat scrim, so the
 * card reads as a popup opened over the app; and one raised card holding the mark, the title and
 * the form. Pages pass content only; nothing here is restyled per page.
 *
 * `showcase` (sign in, sign up) widens the card into two equal panels: the form on the left and,
 * from the lg breakpoint, the product on the brand sweep on the right (AuthShowcase), flush to the
 * card's top, right and bottom edges. The card is as tall as the form; the showcase fills that
 * height. Below lg the panel is hidden and the card is the narrow single column.
 *
 *   <AuthShell title="Welcome back" description="Sign in to your account" showcase>
 *     <Button …>Sign in with Google</Button><AuthDivider /><form>…</form>
 *   </AuthShell>
 */
export function AuthShell({
  title,
  description,
  icon: Icon,
  tone = 'gray',
  showcase = false,
  className,
  children,
}: {
  title?: React.ReactNode
  description?: React.ReactNode
  /** A status mark under the logo (a sent envelope, a check, a warning). */
  icon?: IconComponent
  tone?: BadgeTone
  /** Two panels: the form, then the product showcase (sign in and sign up). */
  showcase?: boolean
  className?: string
  children?: React.ReactNode
}) {
  const form = (
    <div className={cn('flex flex-col gap-6 p-8', className)}>
      <header className="flex flex-col items-start gap-1">
        <img src="/Orchly-icon.svg" alt="Orchly" className="mb-3 size-10 rounded-xl" />
        {Icon && (
          <div className={cn(`tone-${tone}`, 'mb-2 flex size-12 items-center justify-center rounded-full bg-tone')}>
            <Icon className="size-6 text-tone-fg" />
          </div>
        )}
        {title && <h1 className="heading-surface">{title}</h1>}
        {description && <p className="text-sm text-foreground-secondary">{description}</p>}
      </header>
      {children}
    </div>
  )

  return (
    <div className="relative isolate flex min-h-svh w-full flex-col items-center justify-center overflow-hidden px-4 py-12">
      {/* The product behind the card: a screenshot of AI Visibility, softly blurred so its text does
          not pull focus from the form. Scaled past the viewport so the blur's soft rim falls
          off-screen and the picture runs to every edge. */}
      <img
        src="/ai-visibility-dashboard.webp"
        alt=""
        aria-hidden
        className="absolute inset-0 -z-10 size-full scale-105 object-cover object-top-left blur-xs"
      />
      <div aria-hidden className="absolute inset-0 -z-10 bg-scrim" />
      {showcase ? (
        <Card variant="raised" className="grid w-full max-w-sm overflow-hidden lg:max-w-5xl lg:grid-cols-2">
          <div className="flex flex-col justify-center lg:px-6">{form}</div>
          <div className="hidden lg:block">
            <AuthShowcase />
          </div>
        </Card>
      ) : (
        <Card variant="raised" className="w-full max-w-sm overflow-hidden">
          {form}
        </Card>
      )}
    </div>
  )
}

/** "or" between the Google button and the email form. Pulled into the card's gap on each side, so
 *  the two ways in read as one choice rather than three sections. */
export function AuthDivider() {
  return (
    <div className="-my-2 flex items-center gap-3">
      <Separator className="flex-1" />
      <span className="text-xs text-muted-foreground">or</span>
      <Separator className="flex-1" />
    </div>
  )
}

/** The legal line under a sign-in or sign-up form. */
export function AuthTerms({ verb }: { verb: string }) {
  return (
    <p className="text-center text-xs text-muted-foreground">
      By {verb}, you agree to our{' '}
      <Button asChild variant="link" size="xs">
        <a href="https://orchly.ai/privacy-policy/" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
      </Button>{' '}
      and{' '}
      <Button asChild variant="link" size="xs">
        <a href="https://orchly.ai/terms-of-use/" target="_blank" rel="noopener noreferrer">Terms of Service</a>
      </Button>
      .
    </p>
  )
}
