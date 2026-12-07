import { redirect } from 'next/navigation'

/** The Brand page became Brand Brain; old links land on the matching section. */
const SECTION: Record<string, string> = {
  profile: 'company',
  competitors: 'competitors',
  'visual-identity': 'visual',
  'writing-style': 'voice',
  memory: 'personal',
  'knowledge-base': 'files',
  sitemap: 'website',
}

export default async function BrandRedirect({ params, searchParams }: { params: Promise<{ workspaceSlug: string }>; searchParams: Promise<{ section?: string }> }) {
  const [{ workspaceSlug }, { section }] = await Promise.all([params, searchParams])
  redirect(`/${workspaceSlug}/brand-brain${section && SECTION[section] ? `/${SECTION[section]}` : ''}`)
}
