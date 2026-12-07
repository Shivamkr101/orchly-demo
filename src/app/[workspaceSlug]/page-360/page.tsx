'use client'

import { Suspense } from 'react'
import { usePageLayout } from '@/contexts/LayoutContext'
import { RouteSkeleton } from '@/components/ui/route-skeleton'
import { PagesView } from '@/components/pages/PagesView'

export default function PagesPage() {
  usePageLayout({ activeTab: 'page-360', noTopPadding: true })
  // useSearchParams needs a Suspense boundary to prerender.
  return (
    <Suspense fallback={<RouteSkeleton variant="page" />}>
      <PagesView />
    </Suspense>
  )
}
