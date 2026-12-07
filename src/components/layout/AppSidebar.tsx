'use client'

import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ChatBubbleLeftIcon } from '@heroicons/react/24/outline'
import { ArrowRightStartOnRectangleIcon, Cog6ToothIcon, UsersIcon } from '@heroicons/react/24/solid'

import { cn } from '@/lib/utils'
import { APP_CONFIG } from '@/lib/app-config'
import { PanelLeftIcon } from '@/components/icons'
import { capability } from '@/lib/edition/capabilities'
import { useAuthStore } from '@/stores/auth-store'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useSampleMode } from '@/lib/edition/sample'
import { useSignOut } from '@/hooks/useSignOut'
import { Avatar } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { segmentedItem, segmentedTrackClass } from '@/components/ui/segmented'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { InstallSetupNotice } from './InstallSetupNotice'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import { accountMenuSlot, sidebarModeSlot, sidebarNavLeadingSlot, sidebarUsageSlot } from './slots'
import { NavSection } from './nav-parts'
import { getNavModes, modeOf, railGroups, sectionItems, type NavMode, type NavModeId, type NavStructure } from './nav-structure'


/*
 * The app sidebar. Spec: docs/platform/ui-conventions.md.
 *
 *   header   workspace switcher
 *   content  Browse / Agent switch, then that mode's nav (sections of 28px rows)
 *   footer   usage, support and settings, the account menu
 *
 * Collapsed, it becomes an icon rail; hovering the rail slides the full nav out over the page.
 */

/** Browse / Agent. Links, because each mode is somewhere you go; styled as a segmented control. */
function ModeSwitch({ modes, current, onNavigate }: { modes: NavMode[]; current: NavMode; onNavigate?: () => void }) {
  return (
    <div role="tablist" aria-label="Sidebar mode" className={cn(segmentedTrackClass, 'grid w-full grid-cols-2')}>
      {modes.map((m) => (
        <Link
          key={m.id}
          href={m.home}
          role="tab"
          aria-selected={m.id === current.id}
          data-state={m.id === current.id ? 'on' : 'off'}
          onClick={onNavigate}
          className={segmentedItem({ size: 'md' })}
        >
          <span>{m.label}</span>
        </Link>
      ))}
    </div>
  )
}

function NavTree({ nav, activeTab, onNavigate, leading }: {
  nav: NavStructure
  activeTab?: string
  onNavigate?: () => void
  /** A row that heads the mode's own menu rather than standing above it: Orchly Agent. */
  leading?: React.ReactNode
}) {
  return (
    <>
      <SidebarMenu>
        {leading}
        {nav.topLevel.map((item) => (
          <SidebarMenuItem key={item.id}>
            <SidebarMenuButton asChild isActive={activeTab === item.id}>
              <Link href={item.href} onClick={onNavigate}>
                <item.icon />
                <span>{item.title}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
      {nav.sections.map((section) => (
        <NavSection key={section.label} label={section.label}>
          {sectionItems(section).map((item) => (
            <SidebarMenuItem key={item.id}>
              <SidebarMenuButton asChild isActive={activeTab === item.id}>
                <Link href={item.href} onClick={onNavigate}>
                  <item.icon />
                  <span>{item.title}</span>
                  {item.badge && (
                    <Badge tone="brand" size="sm" className="ml-auto">
                      {item.badge}
                    </Badge>
                  )}
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </NavSection>
      ))}
    </>
  )
}

/** An icon button in the sidebar's footer row, named by its tooltip. */
function FooterIcon({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" onClick={onClick} aria-label={label} className="text-sidebar-icon hover:text-sidebar-foreground">
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}

/*
 * The account menu behind the footer's gear: shortcuts into Settings, the admin dashboard for app
 * owners, and signing out. `trigger` is the gear itself (a footer button or a rail row): a DOM
 * element or a ref-forwarding control, since the menu opens from it. `tooltip` names an icon-only
 * trigger on hover.
 */
function AccountMenu({ trigger, tooltip, side, onOpenChange, goToSettings }: {
  trigger: React.ReactElement
  tooltip?: string
  side: 'top' | 'right'
  onOpenChange?: (open: boolean) => void
  goToSettings: (tab: string) => void
}) {
  const user = useAuthStore((s) => s.user)
  const handleSignOut = useSignOut()

  const fullName: string = user?.user_metadata?.full_name || user?.user_metadata?.name || ''
  const email = user?.email || ''
  const displayName = fullName || email || 'User'

  const menu = (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{tooltip ? <TooltipTrigger asChild>{trigger}</TooltipTrigger> : trigger}</DropdownMenuTrigger>
      <DropdownMenuContent className="w-60" side={side} align={side === 'top' ? 'start' : 'end'}>
        <DropdownMenuLabel className="flex items-center gap-2">
          <Avatar fallback={displayName} size="lg" tone="gray" />
          <div className="min-w-0">
            <div className="truncate text-sm text-foreground">{fullName || 'User'}</div>
            <div className="truncate text-xs text-muted-foreground">{email}</div>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => goToSettings('profile')}>
          <Cog6ToothIcon />
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => goToSettings('team')}>
          <UsersIcon />
          Team
        </DropdownMenuItem>
        <accountMenuSlot.Render goToSettings={goToSettings} />
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onClick={() => void handleSignOut()}>
          <ArrowRightStartOnRectangleIcon />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  if (!tooltip) return menu
  return (
    <Tooltip>
      {menu}
      <TooltipContent side="top">{tooltip}</TooltipContent>
    </Tooltip>
  )
}

/*
 * A collapsed rail row: the icon with one word under it, so the rail can be read without hovering.
 * The same colours as a nav row: black word, grey icon, and the active row's icon turns black.
 */
const railItemClass = cn(
  'flex w-full flex-col items-center gap-0.5 rounded-field px-0.5 pt-1.5 pb-1 font-ui text-2xs text-sidebar-foreground',
  'transition-colors duration-150 hover:bg-sidebar-accent data-[active=true]:bg-sidebar-accent',
  '[&>svg]:size-4.5 [&>svg]:shrink-0 [&>svg]:text-sidebar-icon data-[active=true]:[&>svg]:text-sidebar-foreground',
)

function RailItem({ icon: Icon, label, href, onClick, active }: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  href?: string
  onClick?: () => void
  active?: boolean
}) {
  const body = (
    <>
      <Icon />
      <span className="w-full truncate text-center">{label}</span>
    </>
  )
  return (
    <SidebarMenuItem>
      {href ? (
        <Link href={href} data-active={active} aria-current={active ? 'page' : undefined} className={railItemClass}>
          {body}
        </Link>
      ) : (
        <button type="button" onClick={onClick} className={railItemClass}>
          {body}
        </button>
      )}
    </SidebarMenuItem>
  )
}

/** Collapsed: one icon per top-level item and per section, a short name under each. */
function NavRail({ modes, current, nav, activeTab }: { modes: NavMode[]; current: NavMode; nav: NavStructure; activeTab?: string }) {
  const entries = [
    ...nav.topLevel.map((item) => ({ key: item.id, label: item.short ?? item.title, icon: item.icon, href: item.href, ids: [item.id] })),
    ...railGroups(nav).map((g) => ({ key: g.label, label: g.short, icon: g.icon, href: g.items[0].href, ids: g.items.map((i) => i.id) })),
  ]
  return (
    <>
      {/* The mode switch, stacked: the same segmented track and segments as the expanded one. */}
      {modes.length > 1 && (
      <div role="tablist" aria-label="Sidebar mode" className={cn(segmentedTrackClass, 'flex-col self-center')}>
        {modes.map((m) => (
          <Tooltip key={m.id}>
            <TooltipTrigger asChild>
              <Link
                href={m.home}
                role="tab"
                aria-label={m.label}
                aria-selected={m.id === current.id}
                data-state={m.id === current.id ? 'on' : 'off'}
                className={segmentedItem({ size: 'md' })}
              >
                <m.icon />
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right">{m.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      )}
      <SidebarMenu>
        {entries.map((entry) => (
          <RailItem
            key={entry.key}
            icon={entry.icon}
            label={entry.label}
            href={entry.href}
            active={!!activeTab && entry.ids.includes(activeTab)}
          />
        ))}
      </SidebarMenu>
    </>
  )
}

interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  activeTab?: string
}

export function AppSidebar({ activeTab, ...props }: AppSidebarProps) {
  const router = useRouter()
  const params = useParams()
  const { currentWorkspace } = useWorkspaceStore()
  const { state: sidebarState, toggleSidebar } = useSidebar()
  const isCollapsed = sidebarState === 'collapsed'

  const openUpgrade = capability('openUpgrade')
  const openSupportChat = capability('openSupportChat')

  const activeSlug = (params?.workspaceSlug as string) || currentWorkspace?.slug
  const sampleMode = useSampleMode()
  const modes = React.useMemo(
    () => getNavModes(activeSlug ? `/${activeSlug}` : '', { sampleMode }),
    [activeSlug, sampleMode],
  )
  const [lastMode, setLastMode] = useState<NavModeId>('analytics')
  const nav = modeOf(modes, activeTab, lastMode)
  useEffect(() => {
    if (nav.id !== lastMode) setLastMode(nav.id)
  }, [nav.id, lastMode])

  // Hovering the collapsed rail slides the full nav out over the page (the "peek").
  const [peek, setPeek] = useState(false)
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const peekRef = useRef<HTMLDivElement | null>(null)
  const peekPinned = useRef(false)
  const openPeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current)
    peekTimer.current = null
    setPeek(true)
  }
  const closePeek = (delay = 150) => {
    if (peekTimer.current) clearTimeout(peekTimer.current)
    peekTimer.current = setTimeout(() => {
      if (!peekPinned.current) setPeek(false)
    }, delay)
  }
  // A menu opened from the peek renders outside it, so the peek stays out until the menu closes.
  const pinPeekWhileMenuOpen = (open: boolean) => {
    peekPinned.current = open
    if (!open && !peekRef.current?.matches(':hover')) closePeek(250)
  }
  useEffect(() => () => void (peekTimer.current && clearTimeout(peekTimer.current)), [])
  useEffect(() => {
    if (!isCollapsed) setPeek(false)
  }, [isCollapsed])
  useEffect(() => {
    if (!peek) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPeek(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [peek])

  const goToSettings = (tab: string) => router.push(`${activeSlug ? `/${activeSlug}` : ''}/settings/${tab}`)



  const workspaceHeader = (onMenuOpenChange?: (open: boolean) => void) => (
    <div className="flex h-12.5 shrink-0 items-center gap-2 px-4">
      <Link href={activeSlug ? `/${activeSlug}` : '/'} className="shrink-0 transition-opacity hover:opacity-80">
        <img src="/Orchly-icon.svg" alt={APP_CONFIG.name} className="size-5 object-contain" />
      </Link>
      <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
        <WorkspaceSwitcher onUpgradeRequired={openUpgrade} onMenuOpenChange={onMenuOpenChange} />
      </div>
    </div>
  )

  /*
   * Agent mode reads top to bottom as the shape of the work: ask Orchly Agent, then the places its
   * work lands and is set up (Scheduled, Skills, Grids, Documents, Brand Brain), then the roster of
   * specialists, then what you have already asked.
   *
   * The roster sits below the nav, not under Orchly Agent: picking a specialist is the exception, and
   * a list of eight faces there would stand between the reader and every fixed destination.
   */
  const expandedNav = (onNavigate?: () => void) => (
    <>
      {modes.length > 1 && <ModeSwitch modes={modes} current={nav} onNavigate={onNavigate} />}
      {/* Orchly Agent heads the mode's own menu rather than sitting above it: as its own
          SidebarMenu it was a group of one, separated by the same gap that separates Skills from
          the roster, which made the thing you talk to look like a section rather than a row. */}
      <NavTree
        nav={nav}
        activeTab={activeTab}
        onNavigate={onNavigate}
        leading={activeSlug ? <sidebarNavLeadingSlot.Render modeId={nav.id} slug={activeSlug} onNavigate={onNavigate} /> : undefined}
      />
      {activeSlug && <sidebarModeSlot.Render modeId={nav.id} slug={activeSlug} workspaceId={currentWorkspace?.id} onNavigate={onNavigate} />}
    </>
  )

  const usage = <sidebarUsageSlot.Render variant="panel" />

  /*
   * The footer row: the account menu (the gear), the support chat, and the sidebar control at the
   * right end. `onMenuOpenChange` lets the peek stay out while the menu, which renders outside it, is open.
   */
  const footerRow = (sidebarLabel: string, onSidebar: () => void, onMenuOpenChange?: (open: boolean) => void) => (
    <div className="flex items-center gap-0.5 px-1 pb-1">
      <AccountMenu
        side="top"
        tooltip="Account"
        onOpenChange={onMenuOpenChange}
        goToSettings={goToSettings}
        trigger={
          <Button variant="ghost" size="icon" aria-label="Account" className="text-sidebar-icon hover:text-sidebar-foreground">
            <Cog6ToothIcon />
          </Button>
        }
      />
      {openSupportChat && <FooterIcon label="Chat with us" onClick={openSupportChat}><ChatBubbleLeftIcon /></FooterIcon>}
      <span className="flex-1" />
      <FooterIcon label={sidebarLabel} onClick={onSidebar}><PanelLeftIcon /></FooterIcon>
    </div>
  )

  return (
    <>
      <Sidebar
        collapsible="icon"
        onMouseEnter={isCollapsed ? openPeek : undefined}
        onMouseLeave={isCollapsed ? () => closePeek() : undefined}
        {...props}
      >
        <SidebarHeader className="gap-0 p-0 group-data-[collapsible=icon]:items-center">{workspaceHeader()}</SidebarHeader>

        <SidebarContent className="group-data-[collapsible=icon]:px-1">
          {isCollapsed ? <NavRail modes={modes} current={nav} nav={nav} activeTab={activeTab} /> : expandedNav()}
        </SidebarContent>

        <SidebarFooter className="group-data-[collapsible=icon]:px-1">
          {!isCollapsed && <InstallSetupNotice slug={activeSlug} />}
          {!isCollapsed && usage}

          {isCollapsed ? (
            <SidebarMenu>
              <SidebarMenuItem>
                <AccountMenu
                  side="right"
                  goToSettings={goToSettings}
                  trigger={
                    <button type="button" className={railItemClass}>
                      <Cog6ToothIcon />
                      <span className="w-full truncate text-center">Settings</span>
                    </button>
                  }
                />
              </SidebarMenuItem>
              {openSupportChat && <RailItem icon={ChatBubbleLeftIcon} label="Chat" onClick={openSupportChat} />}
              <sidebarUsageSlot.Render variant="rail" />
              <RailItem icon={PanelLeftIcon} label="Expand" onClick={toggleSidebar} />
            </SidebarMenu>
          ) : (
            /* One row: the account menu, the support chat, and collapsing the sidebar at the right end. */
            footerRow('Collapse sidebar', toggleSidebar)
          )}
        </SidebarFooter>
      </Sidebar>

      {isCollapsed && peek && (
        <div
          ref={peekRef}
          onMouseEnter={openPeek}
          onMouseLeave={() => closePeek()}
          className="surface-inverse fixed inset-y-0 left-0 z-60 flex w-(--sidebar-width) flex-col bg-sidebar shadow-popover animate-in fade-in slide-in-from-left-2 duration-150"
        >
          {workspaceHeader(pinPeekWhileMenuOpen)}
          {/* The same spacing SidebarContent uses, since this is the same nav slid out over the page. */}
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-3 pt-1.5 pb-2">{expandedNav(() => setPeek(false))}</div>
          {/* The same footer as the open sidebar; its last button keeps the sidebar open instead. */}
          <div className="flex flex-col gap-2 p-2">
            {usage}
            {footerRow('Expand sidebar', () => { setPeek(false); toggleSidebar() }, pinPeekWhileMenuOpen)}
          </div>
        </div>
      )}

    </>
  )
}
