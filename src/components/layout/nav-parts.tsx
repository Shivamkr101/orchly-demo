'use client'

import * as React from 'react'
import { ChevronDownIcon } from '@heroicons/react/20/solid'

import { cn } from '@/lib/utils'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { SidebarGroupLabel, SidebarMenu } from '@/components/ui/sidebar'

/*
 * A collapsible group in the sidebar ("Analytics", "Agents", "Recents"): the secondary label with a
 * chevron, then its rows. Spacing between groups comes from SidebarContent. Rows are
 * SidebarMenuItem + SidebarMenuButton.
 */
export function NavSection({
  label,
  children,
  collapsible = true,
  className,
}: {
  label: string
  children: React.ReactNode
  collapsible?: boolean
  className?: string
}) {
  if (!collapsible) {
    return (
      <div className={className}>
        <SidebarGroupLabel>{label}</SidebarGroupLabel>
        <SidebarMenu>{children}</SidebarMenu>
      </div>
    )
  }
  return (
    <Collapsible defaultOpen className={cn('group/section', className)}>
      <SidebarGroupLabel asChild className="w-full cursor-pointer hover:text-foreground">
        <CollapsibleTrigger>
          <span className="truncate">{label}</span>
          <ChevronDownIcon className="size-3.5! text-muted-foreground transition-transform duration-200 group-data-[state=closed]/section:-rotate-90" />
        </CollapsibleTrigger>
      </SidebarGroupLabel>
      <CollapsibleContent>
        <SidebarMenu>{children}</SidebarMenu>
      </CollapsibleContent>
    </Collapsible>
  )
}
