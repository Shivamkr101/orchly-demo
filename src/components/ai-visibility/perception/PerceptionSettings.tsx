'use client'

import React, { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { FieldRow, FormSection } from '@/components/ui/form-section'
import { Combobox } from '@/components/ui/combobox'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/toast'
import { ALL_PLATFORMS } from '@/lib/entitlements/platforms'
import { platformLogo, platformName } from '@/lib/platforms'
import { postJson, useInvalidatePerception, usePerceptionPrompts } from './use-perception'
import { sample, useSampleMode } from '@/lib/edition/sample'

/*
 * Perception prompt settings (AI Visibility settings › Topics & Prompts › Perception prompts): whether
 * the weekly set runs, on which platforms, which competitors get their own evaluate prompts, and the
 * category the questions are phrased in. The prompts themselves are in PerceptionPromptsView below it.
 */

const API = '/api/ai-visibility/perception'
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

interface SettingsPayload {
  settings: { enabled: boolean; platforms: string[]; competitor_ids: string[]; category: string | null; country: string; scan_day: number }
  entitled: string[]
  effectivePlatforms: string[]
}

export function PerceptionSettings({ workspaceId }: { workspaceId?: string | null }) {
  const invalidate = useInvalidatePerception()
  const sampleMode = useSampleMode()
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['perception', 'settings', workspaceId, sampleMode],
    queryFn: async ({ signal }) => {
      if (sampleMode) return sample<SettingsPayload>('perception.settings')
      const r = await fetch(`${API}/settings?workspace_id=${workspaceId}`, { signal })
      const j = await r.json()
      if (!r.ok) throw new Error(j?.error || 'Failed')
      return j.data as SettingsPayload
    },
    enabled: sampleMode || !!workspaceId,
  })
  const prompts = usePerceptionPrompts(workspaceId ?? undefined)
  const competitors = (prompts.data?.brands ?? []).filter((b) => !b.isOwn)
  const [category, setCategory] = useState('')
  useEffect(() => { setCategory(data?.settings.category ?? '') }, [data?.settings.category])

  async function save(patch: Record<string, unknown>, done = 'Saved') {
    try {
      await postJson(`${API}/settings`, { workspace_id: workspaceId, ...patch }, 'PATCH')
      await refetch()
      invalidate()
      toast.success(done)
    } catch (e) {
      toast.error('Could not save', { description: (e as Error).message })
    }
  }

  if (isLoading || !data) return <Skeleton className="h-64" />
  const s = data.settings
  const platformOptions = ALL_PLATFORMS.map((p) => ({
    value: p, label: platformName(p), icon: platformLogo(p), locked: !data.entitled.includes(p),
  }))

  return (
      <Card padding="md">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          <FormSection title="Schedule">
            <FieldRow
              label="Run every week"
              hint={`On ${DAYS[s.scan_day]}s. Switch off to keep the prompts and stop the runs.`}
              htmlFor="perception-enabled"
              control={<Switch id="perception-enabled" checked={s.enabled} onCheckedChange={(v) => save({ enabled: v }, v ? 'Weekly runs on' : 'Weekly runs off')} />}
            />
            <Field label="Platforms" htmlFor="perception-platforms" hint={s.platforms.length ? undefined : `Using the default: ${data.effectivePlatforms.map(platformName).join(', ')}.`}>
              <Combobox
                multiple
                options={platformOptions}
                value={s.platforms.length ? s.platforms : data.effectivePlatforms}
                onValueChange={(v: string[]) => save({ platforms: v }, 'Platforms saved')}
                placeholder="Default platforms"
              />
            </Field>
          </FormSection>
          <FormSection title="Questions" description="What the weekly set asks about.">
            <Field label="Competitors with their own evaluation" htmlFor="perception-competitors" hint={s.competitor_ids.length ? undefined : 'Using your first five tracked competitors.'}>
              <Combobox
                multiple
                options={competitors.map((c) => ({ value: c.id, label: c.name }))}
                value={s.competitor_ids}
                onValueChange={(v: string[]) => save({ competitor_ids: v.slice(0, 10) }, 'Competitors saved. Regenerate the prompts to use them.')}
                placeholder="First five tracked competitors"
              />
            </Field>
            <Field label="Category" htmlFor="perception-category" hint="How questions describe what you sell, e.g. marketing attribution software.">
              <div className="flex gap-2">
                <Input id="perception-category" value={category} onChange={(e) => setCategory(e.target.value)} />
                <Button variant="secondary" disabled={category.trim() === (s.category ?? '')} onClick={() => save({ category }, 'Category saved. Regenerate the prompts to use it.')}>Save</Button>
              </div>
            </Field>
          </FormSection>
        </div>
      </Card>
  )
}
