'use client'

import React from 'react'
import { AppSidebar } from '@/components/layout/AppSidebar'
import { MainLayout } from '@/components/layout/MainLayout'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { HeaderProvider } from '@/contexts/HeaderContext'

/**
 * Standalone layout for pages outside the [workspaceSlug] route.
 * These pages don't get the persistent workspace layout, so they need
 * their own sidebar shell. Used by: root /, admin/*, settings root.
 */
interface StandaloneLayoutProps {
  children: React.ReactNode
  activeTab: string
  secondHeader?: React.ReactNode
  noTopPadding?: boolean
}

export function StandaloneLayout({ children, activeTab, secondHeader, noTopPadding }: StandaloneLayoutProps) {
  return (
    <HeaderProvider>
      <div className="flex h-screen">
        <SidebarProvider>
          <AppSidebar activeTab={activeTab} />
          <SidebarInset>
            <MainLayout secondHeader={secondHeader} noTopPadding={noTopPadding}>
              {children}
            </MainLayout>
          </SidebarInset>
        </SidebarProvider>
      </div>
    </HeaderProvider>
  )
}
