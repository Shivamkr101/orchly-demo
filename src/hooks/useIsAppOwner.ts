'use client'

import { useQuery } from '@tanstack/react-query'
import { useAuthStore } from '@/stores/auth-store'

/**
 * Whether the signed-in person is an app owner, as the server says (GET /api/admin/me). The owner
 * list is server-only (lib/app-owner.ts); this flag only decides what the UI shows, and every admin
 * route checks again for itself.
 *
 * `loading` is true until the first answer, so a guard can wait rather than redirect early.
 */
export function useIsAppOwner(): { isAppOwner: boolean; loading: boolean } {
  const userId = useAuthStore((s) => s.user?.id)
  const q = useQuery({
    queryKey: ['app-owner', userId ?? null],
    enabled: !!userId,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const res = await fetch('/api/admin/me')
      if (!res.ok) return false
      const body = (await res.json().catch(() => ({}))) as { isAppOwner?: boolean }
      return body.isAppOwner === true
    },
  })
  return { isAppOwner: q.data === true, loading: !!userId && q.isPending }
}
