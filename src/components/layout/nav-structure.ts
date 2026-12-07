import { HomeIcon, ChartBarIcon, SparklesIcon, GlobeAltIcon, ShoppingBagIcon, DocumentChartBarIcon, RectangleStackIcon } from '@heroicons/react/24/solid'
import type { ComponentType } from "react"
import { BrainSolidIcon } from "@/components/icons/BrainSolidIcon"
import { createRegistry } from "@/lib/edition/registry"

type Icon = ComponentType<{ className?: string }>

export type NavItem = {
  id: string
  title: string
  href: string
  icon: Icon
  badge?: string
  /** The word under its icon in the collapsed rail, when the title is too long for it. */
  short?: string
}

/**
 * A GROUP is one icon in the collapsed rail. It owns a short label (the rail has ~64px of width
 * to say it in) and the items that belong to it.
 */
export type NavGroup = {
  label: string
  short: string
  icon: Icon
  items: NavItem[]
}

/**
 * A SECTION is one heading in the expanded tree, and it can hold more than one group.
 *
 * The two surfaces want different granularity and this is what lets them disagree without the nav
 * being written down twice. Expanded, "Analytics" is a single heading over every measurement
 * surface: organic and AI search are the same question asked of different engines, and reporting
 * is those same numbers written down for someone outside the app. Three headings to say that was
 * two headings wasted. Collapsed, there is no heading at all: there is a 20px icon carrying the
 * whole meaning, and one icon for items spanning traffic, citations, shopping and reports names
 * none of them. So the rail splits Analytics back into Organic Search, AI Search and Reports,
 * which are recognisable as pictures.
 *
 * Everything downstream derives from here: `sectionItems` flattens for the tree, `railGroups`
 * flattens for the rail. Adding an item is one edit, in one place, and both surfaces get it.
 */
export type NavSection = {
  label: string
  groups: NavGroup[]
}

export type NavStructure = {
  topLevel: NavItem[]
  sections: NavSection[]
}

/**
 * The sidebar has two modes, switched at its top: BROWSE, to see what is happening (dashboards,
 * research, the audit and the agent-run boards that grew out of them), and the AGENT side to get
 * work done (the lead agent and every other agent, what they produce, and what they know).
 *
 * The URL decides the mode: every item belongs to exactly one, and the switch shows the mode of the
 * page you are on. Switching goes to that mode's home. There is no remembered mode to fall out of
 * step with the page.
 */
export type NavModeId = "analytics" | "agent"

export type NavMode = NavStructure & {
  id: NavModeId
  label: string
  /** Where the switch goes when this mode is picked. */
  home: string
  icon: Icon
  /** Pages in this mode that the sidebar renders itself, so they are not items here. */
  ids?: string[]
}

interface NavContext {
  basePath: string
  /** Sample answers are shown instead of the workspace's data (@/lib/edition/sample). */
  sampleMode: boolean
}

/** A change to the sidebar's modes, registered by a paid feature from ee/client.ts. */
export type NavContribution = (modes: NavMode[], ctx: NavContext) => NavMode[]

export const navContributions = createRegistry<NavContribution>()

/** Insert a section into a mode before the section with the given label (at the end when absent). */
export function withSection(mode: NavMode, section: NavSection, before?: string): NavMode {
  const at = before ? mode.sections.findIndex((s) => s.label === before) : -1
  const sections = [...mode.sections]
  sections.splice(at === -1 ? sections.length : at, 0, section)
  return { ...mode, sections }
}

export function getNavModes(basePath: string, { sampleMode = false }: { sampleMode?: boolean } = {}): NavMode[] {
  const browse: NavMode = {
    id: "analytics",
    // "Browse": the half you read, as opposed to the half that works for you.
    label: "Browse",
    home: basePath || "/",
    icon: ChartBarIcon,
    topLevel: [{ title: "Home", id: "home", href: basePath || "/", icon: HomeIcon }],
    sections: [
      {
        label: "Analytics",
        groups: [
          {
            label: "Organic Search",
            short: "Organic",
            icon: GlobeAltIcon,
            items: [{ title: "Organic Traffic", id: "organic-traffic", href: `${basePath}/organic/dashboard`, icon: GlobeAltIcon }],
          },
          {
            label: "AI Search",
            short: "AI Search",
            icon: SparklesIcon,
            items: [
              { title: "AI Visibility", id: "ai-visibility", href: `${basePath}/ai-visibility`, icon: SparklesIcon },
              { title: "AI Traffic", id: "ai-traffic", href: `${basePath}/ai-traffic/analytics`, icon: ChartBarIcon },
              { title: "Page 360", id: "page-360", href: `${basePath}/page-360`, icon: RectangleStackIcon },
              { title: "Shopping", id: "shopping", href: `${basePath}/shopping/brands`, icon: ShoppingBagIcon },
            ],
          },
          {
            // Its own rail icon: the organic and AI search icons say nothing about a report.
            label: "Reports",
            short: "Reports",
            icon: DocumentChartBarIcon,
            items: [{ title: "Reports", id: "reporting", href: `${basePath}/reporting`, icon: DocumentChartBarIcon }],
          },
        ],
      },
      {
        label: "Brand",
        groups: [
          {
            label: "Brand Brain",
            short: "Brain",
            icon: BrainSolidIcon,
            items: [{ title: "Brand Brain", id: "brand-settings", href: `${basePath}/brand-brain`, icon: BrainSolidIcon }],
          },
        ],
      },
    ],
  }
  const ctx: NavContext = { basePath, sampleMode }
  return navContributions.list().reduce((modes, contribute) => contribute(modes, ctx), [browse])
}

const itemIds = (m: NavMode): string[] => [...(m.ids ?? []), ...m.topLevel.map((i) => i.id), ...m.sections.flatMap(sectionItems).map((i) => i.id)]

/**
 * The mode the current page belongs to. A page in both (Brand Brain: what agents know, and what a
 * person curates) or in neither (settings) keeps the mode you were already in, so opening it never
 * throws the sidebar to the other side.
 */
export function modeOf(modes: NavMode[], activeTab?: string, preferred?: NavModeId): NavMode {
  const owners = modes.filter((m) => activeTab && itemIds(m).includes(activeTab))
  if (owners.length === 1) return owners[0]
  const kept = (owners.length ? owners : modes).find((m) => m.id === preferred)
  return kept ?? owners[0] ?? modes[0]
}

/** Every item under a section heading, regardless of which rail group owns it. */
export const sectionItems = (section: NavSection): NavItem[] =>
  section.groups.flatMap((g) => g.items)

/** One entry per icon in the collapsed rail, in tree order. */
export const railGroups = (nav: NavStructure): NavGroup[] =>
  nav.sections.flatMap((s) => s.groups)
