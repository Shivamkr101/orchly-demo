'use client'
import { TrashIcon, CheckCircleIcon, ClockIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { useState, useEffect, useRef, useCallback } from 'react'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetBody } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { useRouter } from 'next/navigation'
import { GA_BASED_METHOD_IDS } from '@/lib/ai-traffic/connection-methods'
import { WordPressConnectCard } from '@/components/integrations/WordPressConnectCard'
import { errorMessage } from '@/lib/errors'
import { CloudflareDeployed, CloudflareWorkerVars, GaConnectPanel, InlineCode, StepList, VercelMiddlewareFile } from './PlatformConfigParts'
interface Platform {
  id: string
  name: string
  description: string
  icon: string
  fields: {
    name: string
    label: string
    type: 'text' | 'password'
    placeholder: string
    required: boolean
    help?: string
  }[]
  setupSteps: {
    title: string
    description: string
    code?: string
  }[]
}

interface PlatformConfigDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  platform: Platform | null
  mode: 'add' | 'edit'
  workspaceSlug: string
  onSuccess: () => void
  integration?: {
    platform: string
    configured: boolean
    /** Connected but not yet verified by a first tracked visit. */
    pending?: boolean
    domain?: string
    connectedAt?: string
    apiKey?: string
  }
}

export function PlatformConfigDrawer({
  open,
  onOpenChange,
  platform,
  mode,
  workspaceSlug,
  onSuccess,
  integration,
}: PlatformConfigDrawerProps) {
  const router = useRouter()
  const confirm = useConfirm()

  const handleConnectGA4 = () => {
    router.push(`/${workspaceSlug}/settings/integrations`)
  }

  const [formData, setFormData] = useState<Record<string, string>>({})
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')
  // Cloudflare site discovery: one `zones` call turns the token into a pick-list, so the user
  // never copies a Zone ID / Account ID / domain by hand.
  const [cfZones, setCfZones] = useState<Array<{ zoneId: string; accountId: string; domain: string; accountName: string }>>([])
  const [cfLoading, setCfLoading] = useState(false)
  const [cfError, setCfError] = useState('')
  const [deploymentStatus, setDeploymentStatus] = useState('')
  const [deleting, setDeleting] = useState(false)
  // Orchly never stores the customer's Cloudflare token, so removing the Worker needs one pasted here.
  const [cfRemoveToken, setCfRemoveToken] = useState('')
  // Set once Orchly has disconnected but the Worker is still in Cloudflare, so the manual steps show.
  const [leftoverWorker, setLeftoverWorker] = useState<{ name: string | null; tokenTried: boolean } | null>(null)
  // Last status WordPressConnectCard reported, so the drawer reacts to transitions only.
  const wpStatusRef = useRef<string | null>(null)
  const [envVars, setEnvVars] = useState<{ name: string; value: string }[] | null>(null)
  // Vercel: the middleware the user commits to their own repository. Orchly never deploys it.
  const [middlewareFile, setMiddlewareFile] = useState<{ path: string; contents: string } | null>(null)
  // Keyed per button, so only the value actually copied shows the tick.
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyToClipboard = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {})
    setCopiedKey(key)
    setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 2000)
  }

  const deploymentSuccessRef = useRef(false)
  
  useEffect(() => {
    if (deploymentStatus === 'success') {
      deploymentSuccessRef.current = true
    }
  }, [deploymentStatus])

  // On close, reset the form. A Cloudflare or Vercel connect that succeeded is already saved, so the
  // parent refreshes even when the user closed the drawer without pressing Done.
  useEffect(() => {
    if (!open) {
      if (deploymentSuccessRef.current && (platform?.id === 'cloudflare' || platform?.id === 'vercel')) {
        setTimeout(() => {
          onSuccess()
        }, 100)
        deploymentSuccessRef.current = false
      }

      setFormData({})
      setError('')
      setDeploymentStatus('')
      wpStatusRef.current = null
      setEnvVars(null)
      setMiddlewareFile(null)
      setCopiedKey(null)
      setCfRemoveToken('')
      if (leftoverWorker) {
        setLeftoverWorker(null)
        onSuccess()
      }
    }
  }, [open, platform?.id, onSuccess, leftoverWorker])

  // An existing Vercel integration shows its middleware file again, for a user who has not added it yet.
  useEffect(() => {
    if (!(open && mode === 'edit' && platform?.id === 'vercel' && integration)) return
    fetch(`/api/ai-traffic/integrations/vercel?workspaceSlug=${workspaceSlug}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.integration?.file) setMiddlewareFile(data.integration.file) })
      // The file panel is optional; the rest of the drawer works without it.
      .catch(() => {})
  }, [open, mode, platform?.id, integration, workspaceSlug])

  // An existing Cloudflare integration shows the Worker's variables again.
  useEffect(() => {
    if (open && mode === 'edit' && platform?.id === 'cloudflare' && integration) {
      const fetchEnvVars = async () => {
        try {
          const res = await fetch(`/api/ai-traffic/integrations/cloudflare?workspaceSlug=${workspaceSlug}`)
          if (!res.ok) return

          const data = await res.json()
          if (data.integration?.envVars) {
            setEnvVars([
              { name: 'WORKSPACE_ID', value: data.integration.envVars.WORKSPACE_ID.value },
              { name: 'API_KEY', value: data.integration.envVars.API_KEY.value }
            ])
          }
        } catch {
          // The variables panel is optional; the rest of the drawer works without it.
        }
      }

      fetchEnvVars()
    }
  }, [open, mode, platform?.id, integration, workspaceSlug])

  /*
   * WordPress connects through WordPressConnectCard. Add mode: the moment the plugin connects,
   * run onSuccess, which is what records WordPress as the AI traffic method. Edit mode: a
   * disconnect from inside the card refreshes the parent so it stops claiming tracking is active.
   */
  const handleWordPressStatus = useCallback((status: string) => {
    const prev = wpStatusRef.current
    wpStatusRef.current = status
    if (mode === 'add' && status === 'connected' && prev !== 'connected') onSuccess()
    if (mode === 'edit' && prev !== null && prev !== 'none' && status === 'none') onSuccess()
  }, [mode, onSuccess])

  const handleConnect = async () => {
    if (!platform) return

    // Framer and Webflow track through GA4, which is connected in Integrations.
    if (GA_BASED_METHOD_IDS.has(platform.id)) {
      handleConnectGA4()
      return
    }
    
    setConnecting(true)
    setError('')
    setDeploymentStatus('Validating credentials...')

    try {
      setDeploymentStatus(platform.id === 'vercel' ? 'Connecting your project...' : 'Deploying integration...')
      
      const res = await fetch(`/api/ai-traffic/integrations/${platform.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceSlug, ...formData })
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.details || data.error || 'Failed to connect')
        setDeploymentStatus('')
        return
      }

      setDeploymentStatus('success')

      // Cloudflare and Vercel stay open: the user copies the Worker's variables, or the middleware file.
      if (platform.id === 'cloudflare' && data.envVars) {
        setEnvVars([
          { name: 'WORKSPACE_ID', value: data.envVars.WORKSPACE_ID },
          { name: 'API_KEY', value: data.envVars.API_KEY }
        ])
      } else if (platform.id === 'vercel' && data.file) {
        setMiddlewareFile(data.file)
      } else {
        setTimeout(() => {
          onOpenChange(false)
          onSuccess()
        }, 1500)
      }
    } catch (err) {
      setError(errorMessage(err, 'Failed to connect'))
      setDeploymentStatus('')
    } finally {
      setConnecting(false)
    }
  }

  const handleDelete = async () => {
    if (!integration || !platform) return
    const cfToken = platform.id === 'cloudflare' ? cfRemoveToken.trim() : ''
    const workerStays = platform.id === 'cloudflare' && !cfToken
    const ok = await confirm({
      title: `Remove ${platform.name} Integration?`,
      description: workerStays
        ? 'Without a Cloudflare API token, Orchly can only disconnect on its side. The Worker keeps running on your site until you delete it in Cloudflare. Your historical data is kept.'
        : `This will stop tracking AI traffic from ${platform.name}. Your historical data will be preserved, and you can reconnect anytime.`,
      action: 'Remove Integration',
    })
    if (!ok) return

    setDeleting(true)
    try {
      const res = await fetch(`/api/ai-traffic/integrations/${integration.platform}?workspaceSlug=${workspaceSlug}`, {
        method: 'DELETE',
        ...(cfToken && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiToken: cfToken }) }),
      })
      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete integration')
      }

      // Disconnected in Orchly, but the Worker is still on the site: keep the drawer open with the steps.
      if (platform.id === 'cloudflare' && !data.workerRemoved) {
        setLeftoverWorker({ name: data.workerName ?? null, tokenTried: !!cfToken })
        return
      }

      onOpenChange(false)
      onSuccess()
    } catch (err) {
      setError(errorMessage(err, 'Failed to delete integration'))
    } finally {
      setDeleting(false)
    }
  }

  const isCloudflare = platform?.id === 'cloudflare'

  /** Ask Cloudflare which sites this token can manage. */
  const discoverCloudflareZones = async () => {
    const apiToken = (formData.apiToken || '').trim()
    if (!apiToken) return
    setCfLoading(true); setCfError(''); setCfZones([])
    try {
      const res = await fetch('/api/ai-traffic/integrations/cloudflare/zones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiToken }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Could not read your Cloudflare sites')
      const zones = data.zones ?? []
      setCfZones(zones)
      // One site is the common case; select it so there is nothing left to do but deploy.
      if (zones.length === 1) applyCloudflareZone(zones[0])
    } catch (e) {
      setCfError(errorMessage(e, 'Could not read your Cloudflare sites'))
    } finally {
      setCfLoading(false)
    }
  }

  /** Picking a site fills the three ids the deploy endpoint still needs. */
  const applyCloudflareZone = (z: { zoneId: string; accountId: string; domain: string }) => {
    setFormData((f) => ({ ...f, zoneId: z.zoneId, accountId: z.accountId, domain: z.domain }))
  }

  const isFormValid = () => {
    if (!platform) return false
    if (GA_BASED_METHOD_IDS.has(platform.id)) {
      return formData.siteUrl && formData.siteUrl.trim() !== ''
    }
    // Cloudflare: the ids are discovered, not typed, so validity is "token + a site chosen".
    if (platform.id === 'cloudflare') {
      return !!(formData.apiToken?.trim() && formData.zoneId && formData.accountId && formData.domain)
    }
    return platform.fields
      .filter(field => field.required)
      .every(field => formData[field.name] && formData[field.name].trim() !== '')
  }
  

  if (!platform) return null

  const isGa = GA_BASED_METHOD_IDS.has(platform.id)
  const finish = () => { onOpenChange(false); onSuccess() }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="md">
        <SheetHeader>
          <div className="flex items-center gap-3">
            <img src={platform.icon} alt={platform.name} className="size-10 shrink-0 rounded-lg bg-muted object-contain p-2" />
            <div>
              <SheetTitle>{mode === 'add' ? `Setup ${platform.name}` : `${platform.name} Integration`}</SheetTitle>
              <SheetDescription>
                {mode === 'add'
                  ? 'Configure your integration to start tracking AI traffic'
                  : 'View and manage your integration settings'}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <SheetBody>
          {mode === 'edit' && integration ? (
            <div className="space-y-4">
              {platform.id !== 'wordpress' && !leftoverWorker && (
                <>
                  {integration.pending ? (
                    <div className="flex items-center gap-2 text-sm text-foreground-secondary">
                      <ClockIcon className="size-4 text-warning" />
                      <span>Connected, waiting for the first tracked visit</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-sm text-foreground-secondary">
                      <CheckCircleIcon className="size-4 text-success" />
                      <span>Integration active and tracking traffic</span>
                    </div>
                  )}
                  {integration.domain && (
                    <p className="text-sm text-foreground-secondary">
                      Domain: <span className="font-medium">{integration.domain}</span>
                    </p>
                  )}
                </>
              )}

              {platform.id === 'vercel' && middlewareFile && (
                <div className="border-t border-border pt-4">
                  <VercelMiddlewareFile file={middlewareFile} />
                </div>
              )}

              {platform.id === 'cloudflare' && envVars && (
                <CloudflareWorkerVars envVars={envVars} copiedKey={copiedKey} onCopy={copyToClipboard} />
              )}

              {isGa && (
                <div className="border-t border-border pt-4">
                  <GaConnectPanel platformName={platform.name} onConnect={handleConnectGA4} />
                </div>
              )}

              {/* WordPress: the shared connect card owns status, key rotation and disconnect. */}
              {platform.id === 'wordpress' && (
                <WordPressConnectCard workspaceSlug={workspaceSlug} compact onStatusChange={handleWordPressStatus} />
              )}

              {leftoverWorker && (
                <div className="space-y-4 border-t border-border pt-4">
                  <Alert tone="warning">
                    <ExclamationTriangleIcon />
                    <AlertDescription>
                      {leftoverWorker.tokenTried
                        ? 'Disconnected from Orchly, but Cloudflare did not accept that token, so the Worker is still on your site.'
                        : 'Disconnected from Orchly. The Worker is still on your site, because Orchly does not keep your Cloudflare token.'}
                      {' '}Remove it in Cloudflare to stop it running.
                    </AlertDescription>
                  </Alert>
                  <StepList
                    steps={[
                      <>Go to Cloudflare Dashboard → Workers &amp; Pages</>,
                      <>Open the Worker {leftoverWorker.name ? <InlineCode>{leftoverWorker.name}</InlineCode> : <InlineCode>orchly-ai-traffic-...</InlineCode>}</>,
                      <>Go to Settings and choose Delete. This also removes its routes on your site.</>,
                    ].map((body) => ({ body }))}
                  />
                  <Button onClick={() => onOpenChange(false)} className="w-full">Done</Button>
                </div>
              )}

              {platform.id !== 'wordpress' && !leftoverWorker && (
                <div className="space-y-3 border-t border-border pt-4">
                  {platform.id === 'cloudflare' && (
                    <Field
                      label="Cloudflare API token (optional)"
                      htmlFor="cf-remove-token"
                      hint="Orchly never stores your Cloudflare token. Paste one made with the Edit Cloudflare Workers template to remove the Worker and its route from Cloudflare too. Without it, Orchly only disconnects on its side."
                    >
                      <Input
                        id="cf-remove-token"
                        type="password"
                        placeholder="Enter your API token"
                        value={cfRemoveToken}
                        onChange={(e) => setCfRemoveToken(e.target.value)}
                      />
                    </Field>
                  )}
                  <Button loading={deleting} variant="destructive" onClick={handleDelete} disabled={deleting} className="w-full">
                    {!deleting && <TrashIcon />}
                    {deleting ? 'Removing...' : 'Remove Integration'}
                  </Button>
                  <p className="mt-2 text-xs text-muted-foreground">
                    This will stop tracking AI traffic from {platform.name}.
                  </p>
                </div>
              )}

              {error && (
                <Alert tone="danger">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {platform.id === 'wordpress' ? (
                <WordPressConnectCard workspaceSlug={workspaceSlug} compact onStatusChange={handleWordPressStatus} />
              ) : isGa ? (
                <GaConnectPanel platformName={platform.name} onConnect={handleConnectGA4} />
              ) : (
                <>
                  <div>
                    <h3 className="mb-3 heading-section">Setup Guide</h3>
                    <StepList
                      steps={platform.setupSteps.map((step) => ({
                        warning: step.title === 'Note on Bot Tracking',
                        body: (
                          <>
                            <p className="mb-0.5 text-sm font-medium text-foreground">{step.title}</p>
                            <p>{step.description}</p>
                          </>
                        ),
                      }))}
                    />
                  </div>

                  {platform.fields.length > 0 && (
                    <div className="space-y-4">
                      <h3 className="heading-section">Configuration</h3>
                      {platform.fields.map((field) => (
                        <Field key={field.name} label={field.label} htmlFor={field.name} hint={field.help}>
                          <Input
                            id={field.name}
                            type={field.type}
                            placeholder={field.placeholder}
                            value={formData[field.name] || ''}
                            onChange={(e) => {
                              setFormData({ ...formData, [field.name]: e.target.value })
                              // Changing the token invalidates the sites it produced.
                              if (isCloudflare && field.name === 'apiToken') {
                                setCfZones([]); setCfError('')
                                setFormData((f) => ({ ...f, [field.name]: e.target.value, zoneId: '', accountId: '', domain: '' }))
                              }
                            }}
                          />
                        </Field>
                      ))}

                      {/* Cloudflare: discover sites from the token instead of asking for three ids. */}
                      {isCloudflare && (
                        cfZones.length === 0 ? (
                          <div className="space-y-3">
                            <Button loading={cfLoading}
                              type="button"
                              variant="secondary"
                              size="lg"
                              className="w-full"
                              disabled={!formData.apiToken?.trim() || cfLoading}
                              onClick={discoverCloudflareZones}
                            >
                              {cfLoading ? 'Reading your sites…' : 'Find my sites'}
                            </Button>
                            {cfError && <p className="text-xs text-danger">{cfError}</p>}
                          </div>
                        ) : (
                          <Field
                            label="Site"
                            hint="This Worker will be installed on this site. We read the Zone and Account IDs for you."
                          >
                            <Select
                              value={formData.zoneId || ''}
                              onValueChange={(zoneId) => {
                                const z = cfZones.find((x) => x.zoneId === zoneId)
                                if (z) applyCloudflareZone(z)
                              }}
                            >
                              <SelectTrigger size="lg">
                                <SelectValue placeholder="Select a site" />
                              </SelectTrigger>
                              <SelectContent>
                                {cfZones.map((z) => (
                                  <SelectItem key={z.zoneId} value={z.zoneId}>
                                    {z.domain}{z.accountName ? ` · ${z.accountName}` : ''}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Button
                              type="button"
                              variant="link"
                              className="self-start"
                              onClick={() => { setCfZones([]); setFormData((f) => ({ ...f, zoneId: '', accountId: '', domain: '' })) }}
                            >
                              Use a different token
                            </Button>
                          </Field>
                        )
                      )}
                    </div>
                  )}
                </>
              )}

              {error && (
                <Alert tone="danger">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {deploymentStatus && deploymentStatus !== 'success' && !error && (
                <Alert tone="info">
                  <Spinner />
                  <AlertDescription>{deploymentStatus}</AlertDescription>
                </Alert>
              )}

              {platform.id === 'cloudflare' && deploymentStatus === 'success' && envVars && (
                <CloudflareDeployed envVars={envVars} copiedKey={copiedKey} onCopy={copyToClipboard} onDone={finish} />
              )}

              {platform.id === 'vercel' && deploymentStatus === 'success' && middlewareFile && (
                <div className="space-y-4">
                  <Alert tone="success">
                    <CheckCircleIcon />
                    <AlertDescription>
                      Your project is connected and <InlineCode>ORCHLY_API_KEY</InlineCode> is set on it. Nothing was deployed.
                    </AlertDescription>
                  </Alert>
                  <VercelMiddlewareFile file={middlewareFile} />
                  <Button onClick={finish} className="w-full">Done</Button>
                </div>
              )}

              {/* Actions: hidden for WordPress (the card has its own), GA, and a finished Cloudflare or Vercel connect. */}
              {platform.id !== 'wordpress' &&
               !(platform.id === 'cloudflare' && deploymentStatus === 'success' && envVars) &&
               !(platform.id === 'vercel' && deploymentStatus === 'success' && middlewareFile) &&
               !isGa && (
                <div className="flex gap-3 pt-4">
                  <Button variant="secondary" onClick={() => onOpenChange(false)} className="flex-1">
                    Cancel
                  </Button>
                  <Button loading={connecting} onClick={handleConnect} disabled={connecting || !isFormValid()} className="flex-1">
                    {platform.id === 'vercel'
                      ? (connecting ? 'Connecting...' : 'Connect Project')
                      : (connecting ? 'Deploying...' : 'Deploy Integration')}
                  </Button>
                </div>
              )}
            </div>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
