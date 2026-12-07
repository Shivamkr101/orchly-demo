'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

import { cn } from '@/lib/utils'
import { PageBody, PageHeader } from '@/components/ui/page'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'

/*
 * A page split into sections, each its own route: a section nav on the left and the scrolling
 * section on the right (Brand Brain, Settings). The route's layout renders it, so the nav stays
 * mounted while the section segment changes, and every section is prefetched so the switch is
 * instant. On narrow screens the nav becomes a select above the content.
 *
 *   <SectionLayout
 *     label="Settings"
 *     groups={[{ label: 'Account', items: [{ id: 'personal', label: 'Profile', icon: UserIcon }] }]}
 *     active={section}
 *     href={(id) => `/${slug}/settings/${id}`}
 *   >
 *     {children}
 *   </SectionLayout>
 *
 * An item's label is also its page title, and `description` the line under it, so a section's
 * header and its loading state read from the same list (sectionHeader below).
 */
interface SectionNavItem {
  id: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  /** The line under the section's page title. */
  description?: string
  /** The section's header has a button on the right; its loading state draws a placeholder for it. */
  action?: boolean
  /** A count or a status dot at the end of the nav row. */
  badge?: React.ReactNode
}

export interface SectionNavGroup {
  /** The group's label. The first group usually has none. */
  label?: string
  items: SectionNavItem[]
}

/** A section's page header props (icon, title, description), from its nav item. */
export function sectionHeader(groups: SectionNavGroup[], id: string) {
  const items = groups.flatMap((g) => g.items)
  const it = items.find((i) => i.id === id) ?? items[0]
  return { icon: it.icon, title: it.label, description: it.description }
}

/*
 * A section's loading state, shaped like the loaded page: its real header (and a placeholder for
 * its button), then two cards. A section with a different first paint draws its own.
 */
export function SectionPageSkeleton({ groups, id }: { groups: SectionNavGroup[]; id: string }) {
  const it = groups.flatMap((g) => g.items).find((i) => i.id === id)
  return (
    <>
      <PageHeader {...sectionHeader(groups, id)} actions={it?.action && <Skeleton className="h-9 w-40 rounded-field" />} />
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </>
  )
}

export function SectionLayout({
  label,
  groups,
  active,
  href,
  className,
  children,
}: {
  /** Names the nav for screen readers. */
  label: string
  groups: SectionNavGroup[]
  /** The id of the open section. */
  active: string
  /** The route of a section. */
  href: (id: string) => string
  className?: string
  children: React.ReactNode
}) {
  const router = useRouter()
  const items = groups.flatMap((g) => g.items)
  const routes = items.map((it) => href(it.id))
  const routeKey = routes.join('|')

  // The select on narrow screens navigates by router.push, which has no automatic prefetch.
  React.useEffect(() => {
    routeKey.split('|').forEach((r) => router.prefetch(r))
  }, [router, routeKey])

  return (
    <div className={cn('flex h-full', className)}>
      <nav aria-label={label} className="hidden w-56 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border px-3 py-4 md:flex">
        {groups.map((g, gi) => (
          <SidebarGroup key={g.label ?? gi}>
            {g.label && <SidebarGroupLabel>{g.label}</SidebarGroupLabel>}
            <SidebarMenu>
              {g.items.map((it) => {
                const Icon = it.icon
                return (
                  <SidebarMenuItem key={it.id}>
                    <SidebarMenuButton asChild isActive={active === it.id}>
                      <Link href={href(it.id)} scroll={false} aria-current={active === it.id ? 'page' : undefined}>
                        <Icon />
                        <span>{it.label}</span>
                      </Link>
                    </SidebarMenuButton>
                    {it.badge != null && it.badge !== false && <SidebarMenuBadge className="gap-1.5">{it.badge}</SidebarMenuBadge>}
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <PageBody className="mx-auto w-full max-w-4xl">
          <div className="md:hidden">
            <Select value={active} onValueChange={(id) => router.push(href(id), { scroll: false })}>
              <SelectTrigger aria-label={label} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {groups.map((g, gi) => (
                  <SelectGroup key={g.label ?? gi}>
                    {g.label && <SelectLabel>{g.label}</SelectLabel>}
                    {g.items.map((it) => <SelectItem key={it.id} value={it.id}>{it.label}</SelectItem>)}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
          {children}
        </PageBody>
      </div>
    </div>
  )
}
