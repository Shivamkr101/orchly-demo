import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/components/ui/toast'
import { sendJson } from '@/lib/http'
import { errorMessage } from '@/lib/errors'
import { signupPolicyKey, useSignupPolicy, type SignupPolicyView } from '@/hooks/useSignupPolicy'

/**
 * For the owner of a self-hosted install: whether anyone may sign up, or only people invited to one
 * of its organizations. Every account runs on the install's own keys, so it starts closed.
 */
export function InstanceSignupToggle() {
  const policy = useSignupPolicy()
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: (open: boolean) => sendJson<{ open: boolean }>('/api/instance/signup', { open }, { method: 'PATCH' }),
    onSuccess: ({ open }) => qc.setQueryData<SignupPolicyView>(signupPolicyKey, (v) => (v ? { ...v, open } : v)),
    onError: (e) => toast.error('Could not change who can sign up', { description: errorMessage(e) }),
  })
  if (!policy.data?.isOwner) return null

  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-4 py-3">
      <div className="flex flex-col">
        <span className="text-sm font-medium text-foreground">Anyone can sign up to this install</span>
        <span className="text-sm text-foreground-secondary">
          Off: only people you invite can create an account. Every account uses this install&apos;s API keys.
        </span>
      </div>
      <Switch
        checked={policy.data.open}
        disabled={save.isPending}
        onCheckedChange={(open) => save.mutate(open)}
        aria-label="Anyone can sign up to this install"
      />
    </div>
  )
}
