'use client'
import { TagIcon, BuildingStorefrontIcon, ShoppingBagIcon, ListBulletIcon } from '@heroicons/react/24/solid'

import React from 'react'
import { useFeatureAccess } from '@/hooks/useFeatureAccess'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useSelectShoppingTab, useShoppingTab, useWarmShoppingTab } from './shopping-tabs'
import type { ShoppingTab } from '@/lib/shopping/view'

const TABS: { key: ShoppingTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'brands', label: 'Brands', icon: TagIcon },
  { key: 'merchants', label: 'Merchants', icon: BuildingStorefrontIcon },
  { key: 'products', label: 'Products', icon: ShoppingBagIcon },
  { key: 'prompts', label: 'Prompts', icon: ListBulletIcon },
]

/**
 * The Shopping tab bar. Rendered by the workspace shell from a ref, so it reads the tab from the URL
 * itself rather than from a prop. A click swaps the tab body in place (history.pushState); a hover
 * starts the tab's code and data.
 */
export function ShoppingHeader() {
  const tab = useShoppingTab()
  const select = useSelectShoppingTab()
  const warm = useWarmShoppingTab()
  const { allowed } = useFeatureAccess('shopping')

  // Locked (or still resolving): hide the tab bar so it doesn't sit above the upgrade screen.
  if (!allowed) return null

  return (
    <Tabs value={tab} onValueChange={select}>
      <TabsList>
        {TABS.map((t) => (
          <TabsTrigger key={t.key} value={t.key} icon={t.icon} onMouseEnter={() => warm(t.key)} onFocus={() => warm(t.key)}>
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
