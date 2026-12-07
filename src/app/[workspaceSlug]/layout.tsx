import { loadWorkspaceBoot } from '@/lib/workspace-boot'
import { WorkspaceShellClient } from './workspace-shell'

/**
 * Server half of the workspace layout.
 *
 * Verifies the session from the auth cookie (local JWT check, no auth round trip) and loads
 * the user's workspaces in one embedded query, so the client shell paints with real state
 * instead of waiting on a chain of client round trips behind a full-screen loader.
 *
 * When the token cannot be verified server-side (expired and awaiting client refresh), the
 * shell receives nulls and the client boot path takes over. The redirect
 * to /signin stays client-side for the same reason: only the client can distinguish "expired
 * but refreshable" from "signed out".
 */
export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ workspaceSlug: string }>
}) {
  const { workspaceSlug } = await params
  const { user, workspaces } = await loadWorkspaceBoot()

  return (
    <WorkspaceShellClient bootUser={user} bootWorkspaces={workspaces} workspaceSlug={workspaceSlug}>
      {children}
    </WorkspaceShellClient>
  )
}
