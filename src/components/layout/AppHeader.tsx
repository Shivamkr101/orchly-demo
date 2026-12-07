'use client'
import { ChevronRightIcon } from '@heroicons/react/24/outline'
import { PanelLeftIcon } from '@/components/icons'

import React, { Suspense, useMemo } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { useSidebar } from '@/components/ui/sidebar'
import { aiVisibilityFAQs } from '@/components/ai-visibility/ai-visibility-faqs'
import { HowItWorks } from './HowItWorks'
import { getPageConfig } from './page-config'
import { headerActionsSlot, headerHelpSlot } from './slots'

/*
 * The app header: 48px, a hairline under it. Spec: docs/platform/ui-conventions.md.
 *   left   sidebar toggle, the page's icon, the breadcrumb
 *   right  page tools (how it works), then Ask AI, always last
 */

export function AppHeader({ breadcrumbLeaf }: { breadcrumbLeaf?: string }) {
  return (
    <Suspense fallback={null}>
      <AppHeaderContent breadcrumbLeaf={breadcrumbLeaf} />
    </Suspense>
  )
}

function AppHeaderContent({ breadcrumbLeaf }: { breadcrumbLeaf?: string }) {
  const pathname = usePathname() ?? ''
  const { toggleSidebar } = useSidebar()
  const config = useMemo(() => getPageConfig(pathname, breadcrumbLeaf), [pathname, breadcrumbLeaf])
  const slug = pathname.split('/')[1] || ''
  const path = pathname.replace(/^\/[^/]+/, '') || '/'

  // On the agent's own chat the drawer would open a second copy of the page you are on.
  const showAskAI = !path.startsWith('/agents')
  const crumbs = config.breadcrumb ?? [config.title]

  return (
    <header className="sticky top-0 z-40 flex h-12.5 shrink-0 items-center gap-2 border-b border-border bg-background px-gutter">
      {/* Phones only: on wider screens the sidebar's own footer collapses it. */}
      <Button variant="ghost" size="icon" onClick={toggleSidebar} aria-label="Toggle sidebar" className="md:hidden">
        <PanelLeftIcon />
      </Button>

      {/* Text only: the sidebar already shows where you are, so the header does not repeat the icon. */}
      <nav aria-label="Breadcrumb" className="min-w-0">
        <h1 className="flex min-w-0 items-center gap-1.5 text-sm font-ui">{/* design-lint-ignore heading the breadcrumb trail, not a title */}
          {crumbs.map((seg, i) => {
            const last = i === crumbs.length - 1
            const { label, href } = typeof seg === 'string' ? { label: seg, href: undefined } : seg
            return (
              <React.Fragment key={i}>
                {i > 0 && <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                {href && !last ? (
                  <Link href={`/${slug}${href}`} className="truncate text-foreground-secondary transition-colors hover:text-foreground">
                    {label}
                  </Link>
                ) : (
                  <span className={cn('truncate', last ? 'text-foreground' : 'text-foreground-secondary')}>{label}</span>
                )}
              </React.Fragment>
            )
          })}
        </h1>
      </nav>

      <div className="ml-auto flex items-center gap-2">
        {path.startsWith('/ai-visibility') && (
          <HowItWorks title="How AI visibility tracking works" faqs={aiVisibilityFAQs} />
        )}
        <headerHelpSlot.Render path={path} />
        {showAskAI && <headerActionsSlot.Render />}
      </div>
    </header>
  )
}
