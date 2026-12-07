import { Skeleton } from '@/components/ui/skeleton'
import { PageBody } from '@/components/ui/page'

/**
 * The Analytics tab's shape while its first numbers load: the chart card with its platform cards,
 * then the two ranked lists and the two donuts. Only a first-ever visit sees it; after that the
 * persisted payload paints at once.
 */
export function AITrafficSkeleton() {
  return (
    <div aria-busy="true" className="contents">
    <PageBody>
      <div className="rounded-xl p-5 inset-ring inset-ring-border">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-7 w-20" />
            </div>
          ))}
        </div>
        <Skeleton className="mt-6 h-64 w-full rounded-lg" />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[0, 1].map((card) => (
          <div key={card} className="space-y-3 rounded-xl p-5 inset-ring inset-ring-border">
            <Skeleton className="h-5 w-28" />
            {[0, 1, 2, 3, 4].map((row) => <Skeleton key={row} className="h-7 w-full" />)}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[0, 1].map((card) => (
          <div key={card} className="flex items-center gap-6 rounded-xl p-5 inset-ring inset-ring-border">
            <Skeleton className="size-36 rounded-full" />
            <div className="flex-1 space-y-2">
              {[0, 1, 2].map((row) => <Skeleton key={row} className="h-4 w-full" />)}
            </div>
          </div>
        ))}
      </div>
    </PageBody>
    </div>
  )
}
