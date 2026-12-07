'use client'
import { PlusIcon } from '@heroicons/react/24/outline'
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageBody } from '@/components/ui/page'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { toast } from '@/components/ui/toast'
import { sample } from '@/lib/edition/sample'
import {
  TrackedBrandsTable,
  BrandSuggestionsTable,
  saveCompetitorAliases,
  type AliasField,
  type CompetitorRow,
  type SuggestionRow,
} from '../competitors/CompetitorSettingsTables'
import { CompetitorModal } from '../CompetitorModal'

/**
 * The Competitors section. It stays mounted while another section is shown (`active` false): the
 * tracked list and the suggestions load with the page, and edits made here are kept in local state.
 */
export function CompetitorsSection({ workspaceId, sampleMode, active }: {
  workspaceId: string | undefined
  sampleMode: boolean
  active: boolean
}) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [competitors, setCompetitors] = useState<CompetitorRow[]>([])
  const [showCompetitorDialog, setShowCompetitorDialog] = useState(false)
  const [editingCompetitor, setEditingCompetitor] = useState<CompetitorRow | null>(null)
  const [competitorsTab, setCompetitorsTab] = useState<'tracked' | 'suggestions'>('tracked')
  const [competitorSuggestions, setCompetitorSuggestions] = useState<SuggestionRow[]>([])
  const [trackingBrand, setTrackingBrand] = useState<string | null>(null)

  // After a competitor or suggestion changes here, the cached lists (and the section's brand picker) follow.
  const invalidateLists = () => {
    for (const key of ['ai-settings-competitors', 'ai-competitor-suggestions', 'ai-brands']) {
      queryClient.invalidateQueries({ queryKey: [key] })
    }
  }

  // Seeded into local state, which the edits below update in place.
  const competitorsQ = useQuery({
    queryKey: ['ai-settings-competitors', workspaceId, sampleMode],
    queryFn: async ({ signal }): Promise<CompetitorRow[]> => {
      if (sampleMode) return sample('brand.competitors')
      const response = await fetch(`/api/ai-visibility/competitors?workspace_id=${workspaceId!}`, { signal })
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }))
        throw new Error(errorData.error || 'Unknown error')
      }
      return (await response.json()).competitors || []
    },
    enabled: sampleMode || !!workspaceId,
    staleTime: 60 * 1000,
  })
  useEffect(() => { if (competitorsQ.data) setCompetitors(competitorsQ.data) }, [competitorsQ.data])
  useEffect(() => {
    if (competitorsQ.error) toast.error('Error', { description: `Failed to load competitors: ${competitorsQ.error.message}` })
  }, [competitorsQ.error])

  // Loaded on mount and again when the Suggestions tab opens. Local state after that, since tracking
  // one removes it here.
  const competitorSuggestionsQ = useQuery({
    queryKey: ['ai-competitor-suggestions', workspaceId],
    queryFn: async ({ signal }): Promise<SuggestionRow[]> => {
      const response = await fetch(`/api/ai-visibility/competitors/suggestions?workspace_id=${workspaceId!}`, { signal })
      if (!response.ok) return []
      return (await response.json()).suggestions || []
    },
    enabled: !!workspaceId && !sampleMode,
    staleTime: 60 * 1000,
  })
  useEffect(() => { if (competitorSuggestionsQ.data) setCompetitorSuggestions(competitorSuggestionsQ.data) }, [competitorSuggestionsQ.data])
  useEffect(() => {
    if (competitorsTab === 'suggestions') void competitorSuggestionsQ.refetch()
  }, [competitorsTab]) // eslint-disable-line react-hooks/exhaustive-deps

  const reloadCompetitors = async () => {
    if (!workspaceId) return
    invalidateLists()
    await competitorsQ.refetch()
  }

  const handleTrackBrand = async (brand: { name: string; domain: string }) => {
    if (!workspaceId) return

    setTrackingBrand(brand.domain)
    try {
      const response = await fetch('/api/ai-visibility/competitors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          name: brand.name,
          domain: brand.domain
        })
      })

      if (response.ok) {
        const data = await response.json()
        setCompetitors([...competitors, data.competitor])
        setCompetitorSuggestions(competitorSuggestions.filter(s => s.domain !== brand.domain))
        invalidateLists()
        toast('Success', { description: `Now tracking ${brand.name} as a competitor!` })
      } else {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }))
        toast.error('Error', { description: errorData.error || 'Failed to track brand' })
      }
    } catch {
      toast.error('Error', { description: 'Failed to track brand' })
    } finally {
      setTrackingBrand(null)
    }
  }

  // Inline alias edits: shown at once, replaced by the stored row, rolled back if the save fails.
  const handleAliasesChange = async (id: string, field: AliasField, next: string[]) => {
    const before = competitors
    setCompetitors((cs) => cs.map((c) => (c.id === id ? { ...c, [field]: next } : c)))
    try {
      const saved = await saveCompetitorAliases(id, field, next)
      setCompetitors((cs) => cs.map((c) => (c.id === id ? { ...c, ...saved } : c)))
      invalidateLists()
    } catch (e) {
      setCompetitors(before)
      toast.error('Error', { description: e instanceof Error ? e.message : 'Could not save' })
    }
  }

  const handleDeleteCompetitor = async (competitorToDelete: string) => {
    if (sampleMode) {
      toast('Sample data', { description: 'Competitor management is off while sample data is shown' })
      return
    }

    if (!workspaceId) return

    try {
      const response = await fetch(`/api/ai-visibility/competitors/${competitorToDelete}`, {
        method: 'DELETE'
      })

      if (response.ok) {
        setCompetitors(competitors.filter(c => c.id !== competitorToDelete))
        invalidateLists()
        toast('Success', { description: 'Competitor deleted successfully!' })
      } else {
        toast.error('Error', { description: 'Failed to delete competitor' })
      }
    } catch {
      toast.error('Error', { description: 'Failed to delete competitor' })
    }
  }

  return (
    <>
      {active && (
        <PageBody className="gap-4">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="heading-section">Competitors</h3>
              <p className="mt-0.5 text-xm text-muted-foreground">
                Manage competitors to track across all topics and prompts in your workspace.
              </p>
            </div>
            {competitorsTab === 'tracked' && (
              <Button onClick={() => setShowCompetitorDialog(true)}>
                <PlusIcon />
                Add Competitor
              </Button>
            )}
          </div>

          <Tabs value={competitorsTab} onValueChange={(v) => setCompetitorsTab(v as 'tracked' | 'suggestions')}>
            <TabsList variant="secondary">
              <TabsTrigger value="tracked" count={competitors.length}>Tracked Brands</TabsTrigger>
              <TabsTrigger
                value="suggestions"
                count={!sampleMode && competitorSuggestions.length > 0 ? competitorSuggestions.length : undefined}
              >
                Suggestions
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {competitorsTab === 'tracked' ? (
            <TrackedBrandsTable
              rows={competitors}
              onAliasesChange={sampleMode ? undefined : handleAliasesChange}
              onEdit={(row) => {
                const competitor = competitors.find((c) => c.id === row.id)
                if (!competitor) return
                setEditingCompetitor(competitor)
                setShowCompetitorDialog(true)
              }}
              onDelete={async (id) => {
                if (await confirm({
                  title: 'Delete Competitor?',
                  description: 'This will permanently remove this competitor from tracking across all topics and prompts. This action cannot be undone.',
                })) handleDeleteCompetitor(id)
              }}
            />
          ) : sampleMode ? (
            <Card>
              <EmptyState
                variant="section"
                art="spark"
                title="Not available with sample data"
              />
            </Card>
          ) : (
            <BrandSuggestionsTable
              rows={competitorSuggestions.map((sg) => ({
                id: sg.id, name: sg.name, domain: sg.domain, mention_count: sg.mention_count,
              }))}
              loading={competitorSuggestionsQ.isFetching}
              trackingDomain={trackingBrand}
              onTrack={(row) => {
                const suggestion = competitorSuggestions.find((sg) => sg.id === row.id)
                if (suggestion) handleTrackBrand(suggestion)
              }}
            />
          )}
        </PageBody>
      )}

      <CompetitorModal
        open={showCompetitorDialog}
        onOpenChange={(open) => {
          setShowCompetitorDialog(open)
          if (!open) setEditingCompetitor(null)
        }}
        workspaceId={workspaceId || ''}
        editingCompetitor={editingCompetitor}
        onSaved={reloadCompetitors}
        sampleMode={sampleMode}
      />
    </>
  )
}
