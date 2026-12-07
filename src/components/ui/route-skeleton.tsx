import { Skeleton } from '@/components/ui/skeleton'

/**
 * The one route-level loading skeleton. Every loading.tsx (and inline pre-paint state)
 * picks a variant instead of hand-building its own layout, so the shapes live in one
 * place and a page's loading file stays a one-liner.
 *
 * - page:  title row, KPI cards, chart, table rows (the generic dashboard shape)
 * - board: kanban columns with card stacks (content agent)
 * - inbox: tab row, thread rail, reading pane (activation agent)
 * - chat:  agent rail with avatars, conversation pane with composer (agents)
 */
export type RouteSkeletonVariant = 'page' | 'board' | 'inbox' | 'chat'

export function RouteSkeleton({ variant = 'page' }: { variant?: RouteSkeletonVariant }) {
  if (variant === 'board') {
    return (
      <div className="px-gutter pt-page-top pb-section" aria-busy="true">
        <div className="mb-6 flex items-center justify-between">
          <Skeleton className="h-7 w-44" />
          <div className="flex gap-2">
            <Skeleton className="h-9 w-28 rounded-field" />
            <Skeleton className="size-9 rounded-field" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((col) => (
            <div key={col} className="space-y-3">
              <Skeleton className="h-6 w-28" />
              <Skeleton className="h-28 w-full rounded-xl" />
              <Skeleton className="h-28 w-full rounded-xl" />
              {col < 2 && <Skeleton className="h-28 w-full rounded-xl" />}
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (variant === 'inbox') {
    return (
      <div className="flex h-full flex-col" aria-busy="true">
        <div className="flex items-center gap-4 border-b border-border px-6 py-3">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-6 w-24" />
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="w-80 shrink-0 space-y-2 border-r border-border p-4">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <div key={row} className="space-y-1.5 p-2">
                <div className="flex items-center gap-2">
                  <Skeleton className="size-4 rounded-full" />
                  <Skeleton className="h-4 w-32" />
                </div>
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-3/4" />
              </div>
            ))}
          </div>
          <div className="flex-1 space-y-4 p-6">
            <Skeleton className="h-6 w-72" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-5/6" />
            <Skeleton className="h-10 w-40" />
          </div>
        </div>
      </div>
    )
  }

  /*
   * The chat as it opens: the agent's face, its name and the suggested prompts, over the composer.
   * No agent rail or header bar: the page has neither (agents are in the sidebar), and a skeleton
   * must not promise a layout that never arrives.
   */
  if (variant === 'chat') {
    return (
      <div className="flex h-full flex-col" aria-busy="true">
        <div className="flex flex-1 flex-col items-center justify-center px-6">
          <div className="w-full max-w-190">
            <Skeleton className="size-11 rounded-xl" />
            <Skeleton className="mt-2.5 h-5 w-44" />
            <Skeleton className="mt-2 h-4 w-96 max-w-full" />
            <Skeleton className="mt-6 h-3 w-28" />
            <div className="mt-2 space-y-2">
              {[0, 1, 2, 3].map((row) => <Skeleton key={row} className="h-9 w-full" />)}
            </div>
          </div>
        </div>
        <div className="flex justify-center px-6 pb-6">
          <Skeleton className="h-26 w-full max-w-190 rounded-xl" />
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-section px-gutter pt-page-top pb-section" aria-busy="true">
      <div className="flex items-center justify-between">
        <Skeleton className="h-7 w-48" />
        <div className="flex gap-2">
          <Skeleton className="h-9 w-28 rounded-field" />
          <Skeleton className="size-9 rounded-field" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
      <Skeleton className="h-72 w-full rounded-xl" />
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  )
}
