'use client'

import { Suspense } from 'react'
import { usePostHogPageTracking } from '@/hooks/usePostHogPageTracking'

function PageTrackerContent() {
  usePostHogPageTracking()
  return null
}

export function PageTracker() {
  return (
    <Suspense fallback={null}>
      <PageTrackerContent />
    </Suspense>
  )
} 