'use client'
import { BuildingOffice2Icon, CubeIcon, ScaleIcon, DocumentTextIcon, FlagIcon, GlobeAltIcon, PencilSquareIcon, PhotoIcon, Squares2X2Icon, UsersIcon, UserIcon } from '@heroicons/react/24/solid'

/**
 * The Brand Brain shell: the shared section layout (ui/section-layout) with Brand Brain's nav. It is
 * the route's layout, so it stays mounted while the section (the URL's last segment) changes, and it
 * owns the one Brand Brain request (use-brain.ts). Sections read that through useBrainPage, so
 * moving between them never refetches, and every section is prefetched so the switch is instant.
 */
import { createContext, useContext } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { usePageLayout } from '@/contexts/LayoutContext'
import { Skeleton } from '@/components/ui/skeleton'
import { SectionLayout, SectionPageSkeleton, sectionHeader, type SectionNavGroup } from '@/components/ui/section-layout'
import { isPaused } from '@/lib/brain/types'
import { useBrain, type BrainApi, type BrainData } from './use-brain'

/*
 * The sections: the nav label is also the page title, and `description` is the line under it, so
 * the loading state can draw the real header before the data arrives. `action`: the header has a
 * button on the right.
 */
const BRAIN_NAV: SectionNavGroup[] = [
  { items: [{ id: 'overview', label: 'Overview', icon: Squares2X2Icon }] },
  { label: 'Brand', items: [
    { id: 'company', label: 'Company', icon: BuildingOffice2Icon, description: 'Who you are, where you compete and why customers pick you', action: true },
    { id: 'competitors', label: 'Competitors', icon: ScaleIcon, description: 'Who you\'re compared with in AI answers and search results', action: true },
    { id: 'products', label: 'Products', icon: CubeIcon, description: 'What you sell, what it costs and what it connects to', action: true },
    { id: 'audience', label: 'Audience', icon: UsersIcon, description: 'Who you serve, who you don\'t, and how they talk', action: true },
    { id: 'strategy', label: 'Strategy', icon: FlagIcon, description: 'What matters now, and what agents should push or hold back', action: true },
  ] },
  { label: 'Voice', items: [
    { id: 'voice', label: 'Tone & guidelines', icon: PencilSquareIcon, description: 'How you sound and the rules agents follow when writing', action: true },
    { id: 'visual', label: 'Visual identity', icon: PhotoIcon, description: 'How you look, for covers, featured images and illustrations' },
  ] },
  { label: 'Knowledge', items: [
    { id: 'files', label: 'Files & links', icon: DocumentTextIcon, description: 'Docs and pages agents can search and learn from' },
    { id: 'website', label: 'Website', icon: GlobeAltIcon, description: 'Key pages, re-read monthly. New claims come to you for review', action: true },
  ] },
  { label: 'You', items: [{ id: 'personal', label: 'Personal', icon: UserIcon, description: 'How you like to work. Only you and your agents see it', action: true }] },
]

/** A section's page header props (icon, title, description), from the nav above. */
export function brainHeader(id: string) {
  return sectionHeader(BRAIN_NAV, id)
}

/*
 * The loading state has the loaded page's shape: the overview opens with the company banner and
 * its stats, every other section with its real header, then its cards.
 */
function SectionSkeleton({ id }: { id: string }) {
  if (id !== 'overview') return <SectionPageSkeleton groups={BRAIN_NAV} id={id} />
  return (
    <>
      <Skeleton className="h-50 w-full rounded-2xl" />
      <Skeleton className="h-28 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>
    </>
  )
}

interface BrainPage { workspaceId: string; data: BrainData; api: BrainApi; go: (section: string) => void }
const BrainContext = createContext<BrainPage | null>(null)

/** The shell's data for a section page: null until the workspace and the brain have loaded. */
export function useBrainPage() {
  return useContext(BrainContext)
}

export function BrandBrainShell({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const params = useParams()
  const slug = params.workspaceSlug as string
  const section = (params.section as string) || 'overview'
  const workspace = useWorkspaceStore((s) => s.currentWorkspace)
  const brain = useBrain(workspace?.id)
  usePageLayout({ activeTab: 'brand-settings', noTopPadding: true })

  const href = (id: string) => `/${slug}/brand-brain/${id}`
  const go = (id: string) => router.push(href(id), { scroll: false })

  const data = brain.data
  const count = (id: string): { n?: number; dot?: boolean } => {
    if (!data) return {}
    const live = data.items.filter((i) => i.status !== 'off')
    const review = (k: string) => live.some((i) => i.status === 'review' && i.section === k)
    if (id === 'files') return { n: data.files.length || undefined, dot: live.some((i) => i.status === 'review' && i.source === 'file') }
    if (id === 'personal') return { n: live.filter((i) => i.scope === 'personal').length || undefined }
    if (id === 'strategy') {
      const s = live.filter((i) => i.section === 'strategy')
      return { n: s.filter((i) => !isPaused(i)).length || undefined, dot: s.length === 0 || s.some((i) => isPaused(i)) }
    }
    if (id === 'competitors') return { n: data.competitors || undefined }
    if (['company', 'products', 'audience', 'voice'].includes(id)) return { n: live.filter((i) => i.scope === 'workspace' && i.section === id && i.status === 'active').length || undefined, dot: review(id) }
    return {}
  }

  // The nav with each section's count and a dot when something needs attention.
  const groups = BRAIN_NAV.map((g) => ({
    ...g,
    items: g.items.map((it) => {
      const c = count(it.id)
      if (!c.dot && c.n === undefined) return it
      return {
        ...it,
        badge: (
          <>
            {c.dot && <span className="tone-orange size-1.5 rounded-full bg-tone-solid" aria-label="Needs attention" />}
            {c.n}
          </>
        ),
      }
    }),
  }))

  const value = workspace?.id && data ? { workspaceId: workspace.id, data, api: brain, go } : null

  return (
    <SectionLayout label="Brand Brain" groups={groups} active={section} href={href}>
      {value ? (
        <BrainContext.Provider value={value}>{children}</BrainContext.Provider>
      ) : (
        <SectionSkeleton id={section} />
      )}
    </SectionLayout>
  )
}
