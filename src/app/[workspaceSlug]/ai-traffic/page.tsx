import { redirect } from 'next/navigation'

/** /ai-traffic has no page of its own: go straight to the Analytics tab, server-side. */
export default async function AITrafficPage({ params }: { params: Promise<{ workspaceSlug: string }> }) {
  const { workspaceSlug } = await params
  redirect(`/${workspaceSlug}/ai-traffic/analytics`)
}
