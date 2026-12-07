import * as React from 'react'

import { cn } from '@/lib/utils'
import { Sweep } from '@/components/ui/sweep'

/*
 * The brand illustration: the sweep surface (tone, grain, fading grid) with a few prompts on it, drawn the way the agent's
 * composer shows them (an app chip, then the ask). Used at the top of pages and drawers that
 * connect Orchly to something, to show what the connection makes possible in one glance. One per
 * page at most.
 *
 *   <BrandHero>
 *     <PromptChip icon={<Logo />} label="Search Console">Which pages lost clicks this week?</PromptChip>
 *     <PromptChip icon={…} label="Claude" quiet>…</PromptChip>
 *   </BrandHero>
 */
export function BrandHero({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <Sweep
      strength={0.6}
      className={cn('flex min-h-36 flex-col items-center justify-center gap-2 rounded-2xl px-6 py-8 shadow-control', className)}
    >
      {children}
    </Sweep>
  )
}

/*
 * One prompt on the hero: a black pill with the source's chip (icon and name) and the ask. `quiet`
 * sets a second prompt back so the first reads as the example.
 */
export function PromptChip({
  icon,
  label,
  quiet,
  children,
}: {
  /** An icon element, or an image URL (an app logo). */
  icon?: React.ReactNode | string
  label: string
  quiet?: boolean
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'flex h-10 max-w-full items-center gap-2.5 rounded-full bg-inverse pr-4 pl-1.5 text-sm text-inverse-foreground shadow-card',
        quiet && 'scale-95 opacity-60',
      )}
    >
      <span className="flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-background px-2.5 text-xs font-ui text-foreground [&_:is(svg,img)]:size-3.5">
        {typeof icon === 'string' ? <img src={icon} alt="" className="size-3.5 object-contain" /> : icon}
        {label}
      </span>
      <span className="truncate">{children}</span>
    </div>
  )
}

/*
 * A profile header, the way a social profile shows one: a sweep cover, the logo on a white tile
 * overlapping its lower edge, then the name, a quiet line of facts and the actions. For the one
 * record a page is about (the workspace's company); one per page at most, like BrandHero.
 *
 *   <ProfileBanner logo={getFaviconFromUrl(url, 128)} name="Orchly" meta={[<a …>orchly.ai</a>, 'English']}
 *     actions={<Button>Add knowledge</Button>} />
 */
export function ProfileBanner({
  logo,
  name,
  meta,
  actions,
  className,
}: {
  /** An image URL (a favicon or uploaded logo); the name's first letter shows when there is none. */
  logo?: string | null
  name: React.ReactNode
  /** Short facts under the name, joined by a dot: a website, a market, a language. */
  meta?: React.ReactNode[]
  actions?: React.ReactNode
  className?: string
}) {
  const facts = (meta ?? []).filter((m) => m != null && m !== false && m !== '')
  return (
    <section className={cn('overflow-hidden rounded-2xl border border-input bg-card', className)}>
      <Sweep strength={0.6} className="h-28" />
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 px-card pb-card">
        <span className="relative -mt-10 flex size-20 shrink-0 items-center justify-center rounded-2xl border border-input bg-background shadow-control">
          {logo ? (
            <img src={logo} alt="" className="size-10 rounded-lg object-contain" />
          ) : (
            <span className="heading-page text-muted-foreground">{typeof name === 'string' ? name.slice(0, 1) : ''}</span>
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1 pt-3">
          <h1 className="truncate heading-page">{name}</h1>
          {facts.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground-secondary">
              {facts.map((f, i) => (
                <React.Fragment key={i}>
                  {i > 0 && <span aria-hidden className="text-muted-foreground">·</span>}
                  <span className="min-w-0 truncate">{f}</span>
                </React.Fragment>
              ))}
            </div>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </section>
  )
}
