'use client'
import { PencilIcon } from '@heroicons/react/24/outline'
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PageBody } from '@/components/ui/page'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { InfoTip } from '@/components/ui/info-tip'
import { toast } from '@/components/ui/toast'
import { bareHost } from '@/lib/url'

interface BrandSettings {
  primary_brand_name?: string | null
  primary_brand_domain?: string | null
  aliases?: string[] | null
  alias_domains?: string[] | null
}

function FieldLabel({ htmlFor, label, info }: { htmlFor: string; label: string; info: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      <InfoTip title={label}>{info}</InfoTip>
    </div>
  )
}

/** Placeholder shaped like the input it replaces, so nothing shifts when the value arrives. */
function FieldSkeleton() {
  return <Skeleton className="h-9 w-full rounded-field" />
}

/**
 * The "Your Brand" section. It stays mounted while another section is shown (`active` false) so an
 * edit in progress survives switching sections.
 */
export function BrandSection({ workspaceId, active }: { workspaceId: string | undefined; active: boolean }) {
  const queryClient = useQueryClient()
  const [brandName, setBrandName] = useState('')
  const [brandWebsite, setBrandWebsite] = useState('')
  const [brandAliases, setBrandAliases] = useState('')
  const [brandAliasDomains, setBrandAliasDomains] = useState('')
  const [savingBrand, setSavingBrand] = useState(false)
  const [brandEditMode, setBrandEditMode] = useState(false)

  /*
   * Tracked with a loading flag so the inputs can show placeholders rather than rendering empty and
   * then filling in: an empty Brand Name reads as "not configured", which is a different fact from
   * "still loading", and it invited people to start typing over a value that was about to arrive.
   */
  const brandSettingsQ = useQuery({
    queryKey: ['workspace-brand-settings', workspaceId],
    queryFn: async ({ signal }): Promise<BrandSettings | null> => {
      const response = await fetch(`/api/workspaces/${workspaceId!}`, { signal })
      if (!response.ok) throw new Error('Failed to load brand settings')
      return (await response.json()).workspace ?? null
    },
    enabled: !!workspaceId,
    staleTime: 60 * 1000,
  })
  const loadingBrand = brandSettingsQ.isPending && !!workspaceId
  // Fill the form from what is saved (again after a save or a Cancel refetches it).
  const fillBrandForm = (w: BrandSettings | null | undefined) => {
    const domain = w?.primary_brand_domain || ''
    setBrandName(w?.primary_brand_name || '')
    setBrandWebsite(domain)
    setBrandAliases((w?.aliases || []).join(', '))
    setBrandAliasDomains((w?.alias_domains || []).join(', '))
    return domain
  }
  useEffect(() => {
    if (brandSettingsQ.data === undefined) return
    const domain = fillBrandForm(brandSettingsQ.data)
    setBrandEditMode(!domain)
  }, [brandSettingsQ.data])

  const handleSaveBrand = async () => {
    if (!brandName || !brandWebsite) {
      toast.error('Error', { description: 'Please enter both brand name and website URL' })
      return
    }

    if (!workspaceId) {
      toast.error('Error', { description: 'No workspace selected' })
      return
    }

    setSavingBrand(true)
    try {
      const domain = bareHost(brandWebsite) ?? brandWebsite.trim()

      const aliases = brandAliases.split(',').map(s => s.trim()).filter(Boolean)
      const aliasDomains = brandAliasDomains.split(',').map(s => s.trim()).filter(Boolean)

      const response = await fetch(`/api/workspaces/${workspaceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          primary_brand_name: brandName.trim(),
          primary_brand_domain: domain,
          aliases,
          alias_domains: aliasDomains,
        })
      })

      if (!response.ok) throw new Error('Failed to save')
      setBrandName(brandName.trim())
      setBrandWebsite(domain)
      setBrandEditMode(false)
      // The saved values are what the form, the brand picker and the topic headings read next.
      queryClient.invalidateQueries({ queryKey: ['workspace-brand-settings'] })
      queryClient.invalidateQueries({ queryKey: ['ai-brands'] })
      toast('Success', { description: 'Brand settings saved successfully!' })
    } catch {
      // The route logs the failure; the toast is the person's signal.
      toast.error('Error', { description: 'Failed to save brand settings' })
    } finally {
      setSavingBrand(false)
    }
  }

  if (!active) return null

  return (
    <PageBody className="gap-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="heading-section">Your Brand</h3>
          <p className="mt-0.5 text-xm text-muted-foreground">
            How we recognise you in AI answers: the names to look for, and the domains that count as yours.
          </p>
        </div>
        {/* One explicit way into edit mode, rather than a pencil beside a single field. */}
        {!brandEditMode && !loadingBrand && (
          <Button onClick={() => setBrandEditMode(true)} className="shrink-0">
            <PencilIcon />
            Edit Brand Details
          </Button>
        )}
      </div>

      <Card>
        <div className="space-y-4 p-card">
          <div className="space-y-2">
            <FieldLabel htmlFor="brand-name" label="Brand Name" info="The name we look for in AI answers. Use the name customers say, not the legal entity: “Geico”, not “Government Employees Insurance Company”." />
            {loadingBrand ? <FieldSkeleton /> : (
              <Input
                id="brand-name"
                type="text"
                placeholder="e.g., Zapier, Make, IFTTT"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                disabled={!brandEditMode}
              />
            )}
            <p className="text-xs text-muted-foreground">
              {brandEditMode
                ? 'Enter your company or brand name'
                : 'Your brand name as it appears in AI responses'}
            </p>
          </div>

          <div className="space-y-2">
            <FieldLabel htmlFor="website" label="Website URL" info="Your primary domain. It decides which citations count as your own pages rather than third-party coverage of you." />
            {loadingBrand ? <FieldSkeleton /> : (
            <Input
              id="website"
              type="url"
              placeholder="https://example.com"
              value={brandWebsite}
              onChange={(e) => setBrandWebsite(e.target.value)}
              disabled={!brandEditMode}
            />
            )}
            <p className="text-xs text-muted-foreground">
              {brandEditMode
                ? 'Enter your full website URL including https://'
                : 'Your primary brand domain'}
            </p>
          </div>

          <div className="space-y-2">
            <FieldLabel htmlFor="brand-aliases" label="Also Known As" info="Other names the models might use for you: abbreviations, old names, product names people say instead of the company. Each one you miss is a mention that goes uncounted." />
            {loadingBrand ? <FieldSkeleton /> : (
            <Input
              id="brand-aliases"
              type="text"
              placeholder="e.g., Geico Insurance, GEICO Auto"
              value={brandAliases}
              onChange={(e) => setBrandAliases(e.target.value)}
              disabled={!brandEditMode}
            />
            )}
            <p className="text-xs text-muted-foreground">
              Comma-separated name variations AI models might use for your brand
            </p>
          </div>

          <div className="space-y-2">
            <FieldLabel htmlFor="brand-alias-domains" label="Other Domains" info="Subdomains and alternate domains that are still you, such as a docs or blog subdomain. Without them, a citation of your own help centre counts as somebody else’s page." />
            {loadingBrand ? <FieldSkeleton /> : (
            <Input
              id="brand-alias-domains"
              type="text"
              placeholder="e.g., blog.example.com, shop.example.com"
              value={brandAliasDomains}
              onChange={(e) => setBrandAliasDomains(e.target.value)}
              disabled={!brandEditMode}
            />
            )}
            <p className="text-xs text-muted-foreground">
              Comma-separated subdomains or alternate domains that should count as your brand
            </p>
          </div>

          {brandEditMode && (
            <div className="flex gap-2">
              <Button onClick={handleSaveBrand} loading={savingBrand}>
                {savingBrand ? 'Saving...' : 'Save Brand Settings'}
              </Button>
              {brandWebsite && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    void brandSettingsQ.refetch().then((r) => { fillBrandForm(r.data); setBrandEditMode(false) })
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          )}
        </div>
      </Card>
    </PageBody>
  )
}
