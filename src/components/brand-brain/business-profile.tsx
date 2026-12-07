'use client'

/**
 * What you sell: the business profile the content plan is judged against.
 * The plan drafts it from the site and a person corrects it here; saving marks it edited, so a
 * redraft never overwrites a hand fix. Every suggested article must name one of these offers, so a
 * wrong or missing offer is the first thing to fix when suggestions look off.
 */
import React, { useMemo, useState } from 'react'
import { PencilIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { BusinessProfile } from '@/lib/brand/business-profile'
import type { BrainApi, BrainData } from './use-brain'

const MODEL_LABEL: Record<BusinessProfile['business_model'], string> = {
  local_service: 'Local service business',
  saas: 'Software (SaaS)',
  ecommerce: 'Online store',
  b2b: 'B2B products or services',
  publisher: 'Publisher',
  professional_practice: 'Professional practice',
}
const SCOPE_LABEL: Record<BusinessProfile['market']['scope'], string> = { local: 'Local', national: 'National', global: 'Global' }

const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const path = (u: string | null) => {
  if (!u) return null
  try { return new URL(u).pathname || '/' } catch { return u }
}

function emptyProfile(country: string | null | undefined, language: string | null | undefined): BusinessProfile {
  return {
    business_model: 'b2b', summary: '', offers: [{ name: '', description: '', money_page: null }],
    conversion: { action: '', url: null },
    // The market onboarding recorded, so a profile added by hand plans in the right country.
    market: { country: (country || 'US').slice(0, 2).toUpperCase(), language: (language || 'en').slice(0, 2).toLowerCase(), scope: 'national', service_area: [] },
    audience: '', differentiators: [], products_carried: [], not_offered: [],
  }
}

export function BusinessProfileCard({ data, api }: { data: BrainData; api: BrainApi }) {
  const profile = data.profile?.business_profile ?? null
  const [editing, setEditing] = useState(false)
  // Stable across renders: the dialog resets from it whenever it opens.
  const market = data.profile?.primary_market
  const language = data.profile?.primary_language
  const initial = useMemo(() => profile ?? emptyProfile(market, language), [profile, market, language])

  return (
    <Card>
      <CardHeader actions={<Button variant="secondary" size="sm" onClick={() => setEditing(true)}>{profile ? <PencilIcon /> : <PlusIcon />}{profile ? 'Edit' : 'Add'}</Button>}>
        <CardTitle info="Content suggestions are judged against this. Each suggested article has to sell one of these offers and link to its page.">What you sell</CardTitle>
      </CardHeader>
      <CardContent>
        {!profile ? (
          <p className="text-sm text-muted-foreground">Drafted from your site the first time content ideas are generated.</p>
        ) : (
          <div className="flex flex-col gap-4 text-sm">
            <p className="text-foreground-secondary">{profile.summary}</p>
            <div className="flex flex-wrap gap-1.5">
              <Badge>{MODEL_LABEL[profile.business_model]}</Badge>
              <Badge>{SCOPE_LABEL[profile.market.scope]} · {profile.market.country}</Badge>
              {profile.conversion.action && <Badge>Goal: {profile.conversion.action}</Badge>}
            </div>
            <ul className="flex flex-col gap-2">
              {profile.offers.map((o, i) => (
                <li key={i} className="flex flex-col gap-0.5">
                  <span className="font-medium text-foreground">{o.name}{o.money_page && <span className="ml-2 font-normal text-muted-foreground">{path(o.money_page)}</span>}</span>
                  {o.description && <span className="text-foreground-secondary">{o.description}</span>}
                </li>
              ))}
            </ul>
            {profile.market.service_area.length > 0 && <p className="text-foreground-secondary"><span className="text-foreground">Serves:</span> {profile.market.service_area.join(', ')}</p>}
            {profile.not_offered.length > 0 && <p className="text-foreground-secondary"><span className="text-foreground">Does not offer:</span> {profile.not_offered.join(', ')}</p>}
          </div>
        )}
      </CardContent>
      <ProfileDialog
        open={editing}
        initial={initial}
        onClose={() => setEditing(false)}
        onSave={(p) => { setEditing(false); void api.saveProfile({ business_profile: p }) }}
      />
    </Card>
  )
}

function ProfileDialog({ open, initial, onClose, onSave }: { open: boolean; initial: BusinessProfile; onClose: () => void; onSave: (p: BusinessProfile) => void }) {
  const [p, setP] = useState<BusinessProfile>(initial)
  const [areas, setAreas] = useState(initial.market.service_area.join('\n'))
  const [notOffered, setNotOffered] = useState(initial.not_offered.join('\n'))
  const [carried, setCarried] = useState(initial.products_carried.join('\n'))

  // Each time the dialog opens it starts from what is saved, not from an abandoned edit.
  React.useEffect(() => {
    if (!open) return
    setP(initial)
    setAreas(initial.market.service_area.join('\n'))
    setNotOffered(initial.not_offered.join('\n'))
    setCarried(initial.products_carried.join('\n'))
  }, [open, initial])

  const setOffer = (i: number, patch: Partial<BusinessProfile['offers'][number]>) =>
    setP((cur) => ({ ...cur, offers: cur.offers.map((o, j) => (j === i ? { ...o, ...patch } : o)) }))
  const valid = p.offers.some((o) => o.name.trim())

  const save = () => onSave({
    ...p,
    offers: p.offers.filter((o) => o.name.trim()).map((o) => ({ ...o, money_page: o.money_page?.trim() || null })),
    conversion: { ...p.conversion, url: p.conversion.url?.trim() || null },
    market: { ...p.market, service_area: p.market.scope === 'local' ? lines(areas) : [] },
    not_offered: lines(notOffered),
    products_carried: lines(carried),
  })

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>What you sell</DialogTitle>
          <DialogDescription>Content ideas are chosen to sell these offers, in this market.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Type of business" htmlFor="bp-model">
                <Select value={p.business_model} onValueChange={(v) => setP({ ...p, business_model: v as BusinessProfile['business_model'] })}>
                  <SelectTrigger id="bp-model"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(MODEL_LABEL) as BusinessProfile['business_model'][]).map((m) => <SelectItem key={m} value={m}>{MODEL_LABEL[m]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Where you sell" htmlFor="bp-scope">
                <Select value={p.market.scope} onValueChange={(v) => setP({ ...p, market: { ...p.market, scope: v as BusinessProfile['market']['scope'] } })}>
                  <SelectTrigger id="bp-scope"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(SCOPE_LABEL) as BusinessProfile['market']['scope'][]).map((s) => <SelectItem key={s} value={s}>{SCOPE_LABEL[s]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="In one sentence" htmlFor="bp-summary">
              <Textarea id="bp-summary" rows={2} value={p.summary} onChange={(e) => setP({ ...p, summary: e.target.value })} />
            </Field>
            {p.market.scope === 'local' && (
              <Field label="Areas you serve" htmlFor="bp-areas" hint="One per line, e.g. Palm Beach County, Florida">
                <Textarea id="bp-areas" rows={3} value={areas} onChange={(e) => setAreas(e.target.value)} />
              </Field>
            )}

            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-foreground">Offers</span>
              {p.offers.map((o, i) => (
                <div key={i} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
                  <Input id={`bp-offer-${i}`} aria-label="Offer name" placeholder="Offer name" value={o.name} onChange={(e) => setOffer(i, { name: e.target.value })} />
                  <Input id={`bp-page-${i}`} aria-label="Page that sells it" placeholder="https://… page that sells it" value={o.money_page ?? ''} onChange={(e) => setOffer(i, { money_page: e.target.value })} />
                  <Button variant="ghost" size="icon" aria-label="Remove offer" disabled={p.offers.length === 1} onClick={() => setP({ ...p, offers: p.offers.filter((_, j) => j !== i) })}><TrashIcon /></Button>
                  <Textarea id={`bp-desc-${i}`} aria-label="What it is" rows={2} className="sm:col-span-3" placeholder="What it is, in a sentence" value={o.description} onChange={(e) => setOffer(i, { description: e.target.value })} />
                </div>
              ))}
              {p.offers.length < 8 && (
                <Button variant="secondary" size="sm" className="self-start" onClick={() => setP({ ...p, offers: [...p.offers, { name: '', description: '', money_page: null }] })}><PlusIcon />Add offer</Button>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="What makes someone a customer" htmlFor="bp-goal">
                <Input id="bp-goal" placeholder="Book a free inspection" value={p.conversion.action} onChange={(e) => setP({ ...p, conversion: { ...p.conversion, action: e.target.value } })} />
              </Field>
              <Field label="Where that happens" htmlFor="bp-goal-url" optional>
                <Input id="bp-goal-url" placeholder="https://…" value={p.conversion.url ?? ''} onChange={(e) => setP({ ...p, conversion: { ...p.conversion, url: e.target.value } })} />
              </Field>
            </div>
            <Field label="Who buys" htmlFor="bp-audience">
              <Textarea id="bp-audience" rows={2} value={p.audience} onChange={(e) => setP({ ...p, audience: e.target.value })} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Brands or products you carry" htmlFor="bp-carried" optional hint="One per line">
                <Textarea id="bp-carried" rows={3} value={carried} onChange={(e) => setCarried(e.target.value)} />
              </Field>
              <Field label="What you do not offer" htmlFor="bp-not" optional hint="One per line. Never suggested.">
                <Textarea id="bp-not" rows={3} value={notOffered} onChange={(e) => setNotOffered(e.target.value)} />
              </Field>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!valid}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
