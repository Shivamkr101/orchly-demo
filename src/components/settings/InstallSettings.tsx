'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getJson, sendJson } from '@/lib/http'
import { errorMessage } from '@/lib/errors'
import type { FeatureStatus, InstallStatus } from '@/lib/instance/status'
import type { UpdateContact } from '@/lib/telemetry/update-contacts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { CardLoader, PageError } from '@/components/ui/loading'
import { toast } from '@/components/ui/toast'
import { SettingsDetails, SettingsField, SettingsSection, SettingsView } from './SettingsLayout'

const STATUS_KEY = ['instance-status']

const DEPLOY_PATHS: Record<string, string> = { docker: 'Docker', vercel: 'Vercel', cloudflare: 'Cloudflare Workers', other: 'Other' }

/**
 * For the owner of a self-hosted install: whether the services it runs on answer, and which optional
 * features its environment turns on. A feature that is off names the variables to set; values are
 * never shown.
 */
export function InstallSettings() {
  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: ({ signal }) => getJson<InstallStatus>('/api/instance/status', { signal, fresh: true }),
  })
  const refresh = (
    <Button variant="secondary" onClick={() => void status.refetch()} loading={status.isFetching}>
      Check again
    </Button>
  )

  if (status.isError) {
    return (
      <SettingsView section="install">
        <PageError message={status.error.message} onRetry={() => void status.refetch()} retrying={status.isFetching} />
      </SettingsView>
    )
  }
  const data = status.data

  return (
    <SettingsView section="install" actions={refresh}>
      <SettingsSection title="This install">
        <Card className="px-card">
          {data ? (
            <SettingsDetails
              items={[
                { label: 'Version', value: data.version },
                { label: 'Edition', value: data.edition === 'enterprise' ? 'Enterprise (ee/)' : 'Community' },
                { label: 'Runs on', value: DEPLOY_PATHS[data.deployPath] ?? data.deployPath },
                { label: 'Saved results', value: data.savedResults ? 'On' : 'Off on this platform' },
              ]}
            />
          ) : (
            <CardLoader lines={4} />
          )}
        </Card>
      </SettingsSection>

      <SettingsSection title="Services" description="Checked when this page opens. Orchly does not work without these.">
        <Card>
          {data ? (
            data.services.map((s) => (
              <SettingsField key={s.id} label={s.label} description={s.detail}>
                <Badge tone={s.ok ? 'green' : 'red'}>{s.ok ? 'Working' : 'Not answering'}</Badge>
              </SettingsField>
            ))
          ) : (
            <CardLoader lines={4} />
          )}
        </Card>
      </SettingsSection>

      <SettingsSection
        title="Main features"
        description="Orchly's main screens stay empty until these are set. Set the named variables in this install's environment, then restart or redeploy it."
      >
        <FeatureList features={data?.features.filter((f) => f.core)} lines={2} />
      </SettingsSection>

      <SettingsSection title="Optional features" description="Each one turns on when its variables are set.">
        <FeatureList features={data?.features.filter((f) => !f.core)} lines={6} />
      </SettingsSection>

      <SettingsSection
        title="Release and security updates"
        description="Optional. Orchly emails you when a release or a security fix comes out. Your address is sent to Orchly only when you subscribe."
      >
        {data ? <UpdateEmails contact={data.updates} /> : <Card><CardLoader lines={2} /></Card>}
      </SettingsSection>
    </SettingsView>
  )
}

function FeatureList({ features, lines }: { features: FeatureStatus[] | undefined; lines: number }) {
  return (
    <Card>
      {features ? (
        features.map((f) => (
          <SettingsField
            key={f.id}
            label={f.label}
            description={f.ready ? f.detail : <>Needs {f.needs.map((n, i) => <span key={n}>{i > 0 && ', '}<code className="font-mono text-xs">{n}</code></span>)}</>}
          >
            <Badge tone={!f.ready ? (f.core ? 'red' : 'gray') : f.limited ? 'amber' : 'green'}>{!f.ready ? 'Off' : f.limited ? 'Limited' : 'On'}</Badge>
          </SettingsField>
        ))
      ) : (
        <CardLoader lines={lines} />
      )}
    </Card>
  )
}

/** Subscribe this install's owner to update emails, or show where they go and unsubscribe. */
function UpdateEmails({ contact }: { contact: UpdateContact | null }) {
  const qc = useQueryClient()
  const [email, setEmail] = useState('')
  const [company, setCompany] = useState('')
  const setContact = (updates: UpdateContact | null) =>
    qc.setQueryData<InstallStatus>(STATUS_KEY, (s) => (s ? { ...s, updates } : s))

  const subscribe = useMutation({
    mutationFn: () => sendJson<UpdateContact>('/api/instance/updates', { email, company }, { method: 'PUT' }),
    onSuccess: (saved) => {
      setContact(saved)
      toast.success('Subscribed to update emails')
    },
    onError: (e) => toast.error('Could not subscribe', { description: errorMessage(e) }),
  })
  const unsubscribe = useMutation({
    mutationFn: () => sendJson('/api/instance/updates', {}, { method: 'DELETE' }),
    onSuccess: () => setContact(null),
    onError: (e) => toast.error('Could not unsubscribe', { description: errorMessage(e) }),
  })

  if (contact) {
    return (
      <Card>
        <SettingsField label="Sending to" description={contact.company ? `${contact.email} (${contact.company})` : contact.email}>
          <Button variant="secondary" onClick={() => unsubscribe.mutate()} loading={unsubscribe.isPending}>
            Unsubscribe
          </Button>
        </SettingsField>
      </Card>
    )
  }

  return (
    <Card>
      <SettingsField label="Email" htmlFor="updates-email">
        <Input id="updates-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className="sm:w-72" />
      </SettingsField>
      <SettingsField label="Company" htmlFor="updates-company" description="Optional.">
        <Input id="updates-company" value={company} onChange={(e) => setCompany(e.target.value)} className="sm:w-72" />
      </SettingsField>
      <CardFooter className="justify-end">
        <Button onClick={() => subscribe.mutate()} loading={subscribe.isPending} disabled={!email.trim()}>
          Subscribe
        </Button>
      </CardFooter>
    </Card>
  )
}
