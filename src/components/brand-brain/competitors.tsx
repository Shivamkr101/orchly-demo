'use client'
import { PlusIcon } from '@heroicons/react/24/outline'

import React, { useState, useEffect } from 'react'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { CompetitorModal } from '@/components/ai-visibility/CompetitorModal'
import {
  TrackedBrandsTable, BrandSuggestionsTable, saveCompetitorAliases, type AliasField,
} from '@/components/ai-visibility/competitors/CompetitorSettingsTables'
import { useConfirm } from '@/components/ui/confirm-dialog'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/ui/page'
import { supabase } from '@/lib/supabase'
import { brainHeader } from './shell'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { sampleReadOnly } from '@/components/sample-read-only'
import posthog from 'posthog-js'

/*
 * Competitors: the same list AI Visibility and rank tracking compare against, plus brands AI answers
 * mention alongside you that you could start tracking.
 */

interface Competitor {
  id: string
  name: string
  domain: string
  aliases?: string[]
  alias_domains?: string[]
  created_at: string
}

interface CompetitorSuggestion {
  id: string
  name: string
  domain: string
  mention_count: number
  is_suggestion: boolean
}

export function CompetitorsView({ workspaceId }: { workspaceId: string }) {
  const [competitors, setCompetitors] = useState<Competitor[]>([])
  const [suggestions, setSuggestions] = useState<CompetitorSuggestion[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const [activeTab, setActiveTab] = useState<'tracked' | 'suggestions'>('tracked')
  const [showDialog, setShowDialog] = useState(false)
  const confirm = useConfirm()
  const [editingCompetitor, setEditingCompetitor] = useState<Competitor | null>(null)
  const [addingSuggestion, setAddingSuggestion] = useState<string | null>(null)
  const sampleMode = useSampleMode()

  const loadCompetitors = async () => {
    if (sampleMode) {
      setCompetitors(await sample<Competitor[]>('brand-brain.competitors'))
      setLoading(false)
      return
    }
    try {
      setLoading(true)
      const { data, error } = await supabase
        .from('ai_competitors')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
      if (!error) {
        // name is nullable in the table; a nameless row falls back to its domain rather than a blank cell.
        setCompetitors((data || []).map((c) => ({
          id: c.id,
          name: c.name ?? c.domain,
          domain: c.domain,
          aliases: c.aliases ?? undefined,
          alias_domains: c.alias_domains ?? undefined,
          created_at: c.created_at ?? '',
        })))
      }
    } catch (error) {
      posthog.captureException(error, { source: 'brand-brain-competitors' })
    } finally {
      setLoading(false)
    }
  }

  const loadSuggestions = async () => {
    if (sampleMode) {
      setSuggestions(await sample<CompetitorSuggestion[]>('brand-brain.competitorSuggestions'))
      return
    }
    try {
      setLoadingSuggestions(true)
      const res = await fetch(`/api/ai-visibility/competitors/suggestions?workspace_id=${workspaceId}`)
      if (res.ok) {
        const data = await res.json()
        setSuggestions(data.suggestions || [])
      }
    } catch (error) {
      posthog.captureException(error, { source: 'brand-brain-competitor-suggestions' })
    } finally {
      setLoadingSuggestions(false)
    }
  }

  useEffect(() => {
    loadCompetitors()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the loader reads only these two
  }, [workspaceId, sampleMode])

  useEffect(() => {
    if (activeTab === 'suggestions' && suggestions.length === 0) {
      loadSuggestions()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- load once, when the tab first opens
  }, [activeTab])

  const handleSaved = () => {
    loadCompetitors()
  }

  const handleDelete = async (competitorToDelete: string) => {
    if (sampleMode) { sampleReadOnly('Brand Brain'); return }
    const ok = await confirm({
      title: 'Delete competitor?',
      description: 'This will remove the competitor from all tracking across AI visibility and organic ranking.',
    })
    if (!ok) return
    try {
      const res = await fetch(`/api/ai-visibility/competitors/${competitorToDelete}`, { method: 'DELETE' })
      if (res.ok) {
        setCompetitors(competitors.filter(c => c.id !== competitorToDelete))
        toast('Competitor deleted')
      }
    } catch {
      toast.error('Error', { description: 'Failed to delete competitor' })
    }
  }

  // Inline alias edits: shown at once, replaced by the stored row, rolled back if the save fails.
  const handleAliasesChange = async (id: string, field: AliasField, next: string[]) => {
    if (sampleMode) { sampleReadOnly('Brand Brain'); return }
    const before = competitors
    setCompetitors((cs) => cs.map((c) => (c.id === id ? { ...c, [field]: next } : c)))
    try {
      const saved = await saveCompetitorAliases(id, field, next)
      setCompetitors((cs) => cs.map((c) => (c.id === id ? { ...c, ...saved } : c)))
    } catch (e) {
      setCompetitors(before)
      toast.error('Error', { description: e instanceof Error ? e.message : 'Could not save' })
    }
  }

  const handleAddSuggestion = async (suggestion: CompetitorSuggestion) => {
    if (sampleMode) { sampleReadOnly('Brand Brain'); return }
    setAddingSuggestion(suggestion.id)
    try {
      const res = await fetch('/api/ai-visibility/competitors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace_id: workspaceId, name: suggestion.name, domain: suggestion.domain })
      })
      if (res.ok) {
        const data = await res.json()
        setCompetitors([...competitors, data.competitor || data])
        setSuggestions(suggestions.filter(s => s.id !== suggestion.id))
        toast(`${suggestion.name} added as competitor`)
      }
    } catch {
      toast.error('Error', { description: 'Failed to add competitor' })
    } finally {
      setAddingSuggestion(null)
    }
  }

  return (
    <div className="flex flex-col gap-section">
      <PageHeader
        {...brainHeader('competitors')}
        actions={
          <Button onClick={() => { setEditingCompetitor(null); setShowDialog(true) }}>
            <PlusIcon />
            Add competitor
          </Button>
        }
      />

      <div className="flex flex-col gap-4">
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'tracked' | 'suggestions')}>
        <TabsList variant="secondary">
          <TabsTrigger value="tracked" count={competitors.length}>Tracked</TabsTrigger>
          <TabsTrigger value="suggestions">Suggestions</TabsTrigger>
        </TabsList>
      </Tabs>

      {activeTab === 'tracked' ? (
        <TrackedBrandsTable
          rows={competitors}
          loading={loading}
          onEdit={(row) => {
            const competitor = competitors.find((c) => c.id === row.id)
            if (!competitor) return
            setEditingCompetitor(competitor)
            setShowDialog(true)
          }}
          onDelete={(id) => void handleDelete(id)}
          onAliasesChange={sampleMode ? undefined : handleAliasesChange}
        />
      ) : (
        <BrandSuggestionsTable
          rows={suggestions}
          loading={loadingSuggestions}
          trackingDomain={suggestions.find((sg) => sg.id === addingSuggestion)?.domain ?? null}
          onTrack={(row) => {
            const suggestion = suggestions.find((sg) => sg.id === row.id)
            if (suggestion) void handleAddSuggestion(suggestion)
          }}
        />
      )}
      </div>

      <CompetitorModal
        open={showDialog}
        onOpenChange={(open) => {
          setShowDialog(open)
          if (!open) setEditingCompetitor(null)
        }}
        workspaceId={workspaceId}
        editingCompetitor={editingCompetitor}
        onSaved={handleSaved}
      />
    </div>
  )
}
