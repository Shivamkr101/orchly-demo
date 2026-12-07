import * as React from 'react'
import { ArrowTopRightOnSquareIcon, BookOpenIcon } from '@heroicons/react/24/outline'

import { Card } from '@/components/ui/card'
import { BrandHero, PromptChip } from '@/components/ui/brand-hero'
import { ACCESS_LABEL, INTEGRATIONS_OVERVIEW_URL, type IntegrationAbout } from '@/lib/integrations/providers'

/*
 * The parts of an integration's detail view, laid out like an app page:
 *
 *   IntegrationHeader    logo tile, name and status, tagline, actions on the right
 *   IntegrationHero      the brand hero (ui/brand-hero) with up to three things you can ask once
 *                        connected; the drawer shows one app's, the integrations page several
 *   IntegrationAside     category, access, what it is used for, links
 *   DetailsTable         the connection's facts as label and value rows
 *
 * Settings composes these inside the drawer and uses the hero atop the page; the copy comes from
 * each provider (lib/integrations/providers.ts).
 */

type Logo = React.ComponentType<{ className?: string }>

export function IntegrationHeader({
  logo: Logo,
  title,
  status,
  tagline,
  actions,
}: {
  logo: Logo
  /** The name. Pass the drawer's title element so it stays the dialog's accessible name. */
  title: React.ReactNode
  status?: React.ReactNode
  tagline: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <header className="flex flex-col gap-4">
      <div className="flex size-12 items-center justify-center rounded-xl bg-background shadow-card">
        <Logo className="size-7" />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2 text-xl text-foreground">
            {title}
            {status}
          </div>
          <p className="text-sm text-foreground-secondary">{tagline}</p>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </header>
  )
}

export interface HeroPrompt {
  logo: Logo
  name: string
  text: string
}

/* Up to three prompts, one app or several. The first leads; the rest sit back as further examples. */
export function IntegrationHero({ prompts }: { prompts: HeroPrompt[] }) {
  if (prompts.length === 0) return null
  return (
    <BrandHero>
      {prompts.slice(0, 3).map(({ logo: Logo, name, text }, i) => (
        <PromptChip key={`${name}-${i}`} icon={<Logo />} label={name} quiet={i > 0}>
          {text}
        </PromptChip>
      ))}
    </BrandHero>
  )
}

function AsideItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <dt className="text-xs text-foreground-secondary">{label}</dt>
      <dd className="flex flex-col gap-1 text-sm text-foreground">{children}</dd>
    </div>
  )
}

function AsideLink({ href, icon: Icon, children }: { href: string; icon: Logo; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-2 underline decoration-border-emphasis underline-offset-4 transition-colors hover:decoration-current"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      {children}
    </a>
  )
}

export function IntegrationAside({ entry, name }: { entry: IntegrationAbout; name: string }) {
  return (
    <dl className="flex flex-col gap-5">
      <AsideItem label="Category">{entry.category}</AsideItem>
      <AsideItem label="Access">{ACCESS_LABEL[entry.access]}</AsideItem>
      {entry.uses.length > 0 && (
        <AsideItem label="Used for">
          {entry.uses.map((u) => (
            <span key={u}>{u}</span>
          ))}
        </AsideItem>
      )}
      <AsideItem label="Built by">Orchly</AsideItem>
      <AsideItem label="Resources">
        {entry.website && (
          <AsideLink href={entry.website} icon={ArrowTopRightOnSquareIcon}>
            {name}
          </AsideLink>
        )}
        <AsideLink href={entry.guide ?? INTEGRATIONS_OVERVIEW_URL} icon={BookOpenIcon}>
          {entry.guide ? 'Setup guide' : 'Integrations guide'}
        </AsideLink>
      </AsideItem>
    </dl>
  )
}

export interface DetailRow {
  icon: Logo
  label: string
  value: React.ReactNode
}

export function DetailsTable({ rows }: { rows: DetailRow[] }) {
  return (
    <Card className="divide-y divide-border overflow-hidden">
      {rows.map(({ icon: Icon, label, value }) => (
        <div key={label} className="grid grid-cols-[minmax(0,12rem)_1fr] items-center">
          <div className="flex items-center gap-2 px-4 py-3 text-sm text-foreground-secondary">
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            {label}
          </div>
          <div className="min-w-0 truncate border-l border-border px-4 py-3 text-sm text-foreground">{value}</div>
        </div>
      ))}
    </Card>
  )
}

/* The body's two columns: the aside on the left from md up, the main column taking the rest. */
export function IntegrationColumns({ aside, children }: { aside: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-10 md:grid-cols-[12rem_1fr]">
      <div className="order-last md:order-first">{aside}</div>
      <div className="flex min-w-0 flex-col gap-8">{children}</div>
    </div>
  )
}
