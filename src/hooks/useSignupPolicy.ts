import { useQuery } from '@tanstack/react-query'
import { getJson } from '@/lib/http'

/** Whether this install takes new accounts, and whether the signed-in person owns it (GET /api/instance/signup). */
export interface SignupPolicyView { open: boolean; isOwner: boolean }

export const signupPolicyKey = ['instance-signup'] as const

export function useSignupPolicy() {
  return useQuery({
    queryKey: signupPolicyKey,
    queryFn: ({ signal }) => getJson<SignupPolicyView>('/api/instance/signup', { signal, fresh: true }),
    staleTime: 60_000,
  })
}
