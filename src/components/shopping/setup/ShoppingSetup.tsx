'use client'
import { ShoppingBagIcon } from '@heroicons/react/24/solid'

import React from 'react'
import { SetupCard } from '@/components/ui/empty-state'
import { useWorkspaceStore } from '@/stores/workspace-store'
import type { SetupApi } from '@/components/setup/SetupGate'
import { CatalogImport } from './CatalogImport'

/** Shopping's setup card: bring the product catalog in (docs/platform/ui-conventions.md). */
export function ShoppingSetup({ refresh }: SetupApi) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id) ?? ''
  return (
    <SetupCard
      icon={ShoppingBagIcon}
      title="Add your products"
      description="See how often AI assistants recommend each of your products, at what price, and which competitors win instead."
      docs={['shopping']}
    >
      <CatalogImport workspaceId={workspaceId} onDone={refresh} />
    </SetupCard>
  )
}
