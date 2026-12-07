'use client'
import { MagnifyingGlassIcon, SparklesIcon, ListBulletIcon, LinkIcon, UsersIcon, Cog6ToothIcon, ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline'

import React from 'react'
import { useParams, usePathname } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { goToTab, tabFromPath } from './tab-loaders'
import { warmTab } from './prefetch'

const TABS = [
  { key: 'overview', label: 'Overview', icon: SparklesIcon },
  { key: 'prompts', label: 'Prompts', icon: ListBulletIcon },
  { key: 'citations', label: 'Citations', icon: LinkIcon },
  { key: 'competitors', label: 'Competitors', icon: UsersIcon },
  { key: 'perception', label: 'Perception', icon: ChatBubbleLeftRightIcon },
  { key: 'query-fanouts', label: 'Query Fanouts', icon: MagnifyingGlassIcon },
  { key: 'settings', label: 'Settings', icon: Cog6ToothIcon },
] as const

/**
 * The section's tabs. A click is history.pushState, not a navigation: the section layout reads the
 * tab from the path, Next syncs the path into usePathname, and only the tab body changes. Pointing
 * at a tab starts its code chunk and its first query with the current filters.
 */
export function AIVisibilityHeader() {
  const workspaceSlug = useParams().workspaceSlug as string
  const activeTab = tabFromPath(usePathname()) ?? 'overview'
  const qc = useQueryClient()

  const go = (tab: string) => {
    if (tab === activeTab) return
    goToTab(workspaceSlug, tab)
  }

  return (
    <Tabs value={activeTab} onValueChange={go}>
      <TabsList>
        {TABS.map((t) => (
          <TabsTrigger
            key={t.key}
            value={t.key}
            icon={t.icon}
            onMouseEnter={() => warmTab(qc, t.key)}
            onFocus={() => warmTab(qc, t.key)}
          >
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
