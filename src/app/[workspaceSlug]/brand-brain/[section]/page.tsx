'use client'

import { use } from 'react'
import { notFound } from 'next/navigation'
import { BrandBrainSection } from '@/components/brand-brain/section-page'
import { BRAIN_SECTION_IDS } from '@/components/brand-brain/section-ids'

export default function BrandBrainSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = use(params)
  // A typed-in section that does not exist would otherwise show an empty page.
  if (!BRAIN_SECTION_IDS.includes(section)) notFound()
  return <BrandBrainSection section={section} />
}
