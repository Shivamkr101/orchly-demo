'use client'

import { HomePage } from '@/components/HomePage'
import { usePageLayout } from '@/contexts/LayoutContext'

export default function WorkspaceHomePage() {
  usePageLayout({ activeTab: 'home', noTopPadding: true })

  return <HomePage />
}
