'use client'

import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useSampleMode } from '@/lib/edition/sample'
import type { SetupFeature, SetupStatus } from '@/lib/setup/registry'

/*
 * Has this workspace set up a feature? (docs/platform/ui-conventions.md)
 *
 * Built so a workspace that HAS set up never waits on the answer. The last answer is kept per
 * workspace in localStorage and used as the starting value: a set-up feature renders its page at
 * once while the server re-checks in the background, and the setup card appears only if the server
 * says otherwise. Only a first-ever visit (no remembered answer) waits for the check, and it is one
 * small request that answers for every gated feature at once.
 *
 * `ready` is undefined only while that first check is in flight.
 */

const key = (ws: string) => `setup-status:${ws}`

function remembered(ws: string): SetupStatus | undefined {
  try {
    const raw = localStorage.getItem(key(ws))
    return raw ? (JSON.parse(raw) as SetupStatus) : undefined
  } catch {
    return undefined
  }
}

function remember(ws: string, s: SetupStatus) {
  try { localStorage.setItem(key(ws), JSON.stringify(s)) } catch { /* private window: just no fast path */ }
}

export function useSetupStatus(feature: SetupFeature) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspace?.id) ?? ''
  const sampleMode = useSampleMode()
  const qc = useQueryClient()
  const queryKey = ['setup-status', workspaceId]

  const q = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<SetupStatus> => {
      const res = await fetch(`/api/setup-status?workspace_id=${workspaceId}`, { signal })
      if (!res.ok) throw new Error('setup status failed')
      const { status } = await res.json()
      remember(workspaceId, status)
      return status
    },
    enabled: !!workspaceId && !sampleMode,
    initialData: () => (workspaceId ? remembered(workspaceId) : undefined),
    initialDataUpdatedAt: 0, // always re-check in the background, never trust a remembered answer for long
    staleTime: 5 * 60_000,
    retry: 1,
  })

  /** Re-check after a setup action, and remember the new answer. */
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey }), [qc, workspaceId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Sample mode shows the populated product; a failed check never locks a user out of their data.
  const ready = sampleMode ? true : q.data ? q.data[feature] : q.isError ? true : undefined
  return { ready, refresh }
}
