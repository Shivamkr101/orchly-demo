import { redirect } from 'next/navigation'
import { BRAIN_SECTION_IDS } from '@/components/brand-brain/section-ids'

/**
 * Brand Brain sections are routes (/brand-brain/company). The bare path opens the overview, and an
 * old ?section= link lands on the section it named.
 */
export default async function BrandBrainIndex({ params, searchParams }: { params: Promise<{ workspaceSlug: string }>; searchParams: Promise<{ section?: string }> }) {
  const [{ workspaceSlug }, { section }] = await Promise.all([params, searchParams])
  redirect(`/${workspaceSlug}/brand-brain/${section && BRAIN_SECTION_IDS.includes(section) ? section : 'overview'}`)
}
