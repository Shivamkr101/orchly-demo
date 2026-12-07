'use client'

import { keepPreviousData, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { sample, useSampleMode } from '@/lib/edition/sample'
import { toDay } from '@/lib/dates/calendar'
import type { Tables } from '@/types/database'
import { getJson, sendJson } from '@/lib/http'

/** The filters every Perception view shares. */
export interface PerceptionFilters {
  workspaceId?: string
  range: { from: Date; to: Date }
  platform: string
  brandId?: string | null
}

function rangeParams(f: PerceptionFilters): URLSearchParams {
  const sp = new URLSearchParams()
  if (f.workspaceId) sp.set('workspace_id', f.workspaceId)
  sp.set('date_from', toDay(f.range.from))
  sp.set('date_to', toDay(f.range.to))
  if (f.platform && f.platform !== 'all') sp.set('platform', f.platform)
  if (f.brandId) sp.set('brand_id', f.brandId)
  return sp
}

// Perception routes answer `{ data }`.
const getData = async <T,>(url: string, signal?: AbortSignal): Promise<T> => (await getJson<{ data: T }>(url, { signal })).data
export const postJson = async <T = unknown,>(url: string, body: unknown, method: 'POST' | 'PATCH' = 'POST'): Promise<T> =>
  (await sendJson<{ data: T } | null>(url, body, { method }))?.data as T

const BASE = '/api/ai-visibility/perception'
const STALE = 5 * 60_000

// Types (mirror lib/perception/queries.ts)

export interface TrackedBrand { id: string; name: string; domain: string | null; isOwn: boolean }
export interface GroupStat {
  groupId: string; label: string; origin: 'found' | 'target'
  answers: number; positive: number; neutral: number; negative: number
  phrasings: number; platforms: string[]; lastSeen: string
  recentAnswers: number; prominence: number; totalAnswers: number; recentTotal: number
  supported: number; contradicted: number
}
export interface MarketCell { groupId: string; brandId: string; answers: number; score: number; namedFirst: number; named: number }
interface BrandTone { brandId: string; answers: number; positive: number; neutral: number; negative: number; negativeAnswers: number }
interface PerceptionStatus {
  prompts: number; enabled: boolean; generatedAt: string | null; lastRunAt: string | null; lastAnswerAt: string | null; category: string | null
}
export interface OverviewData {
  brands: TrackedBrand[]; brand: TrackedBrand | null; status: PerceptionStatus
  targets?: { id: string; label: string }[]
  attributes: GroupStat[]; objections: GroupStat[]; market: MarketCell[]; tone: BrandTone[]
}
export interface ClaimRow {
  claimKey: string; claimText: string; factId: string | null; answers: number; statements: number
  contradicted: number; supported: number; dismissed: number; platforms: string[]; lastSeen: string; verdict: string
}
export interface FactRow {
  id: string; section: string; content: string; checking: boolean
  supported: number; contradicted: number; answers: number; lastSeen: string | null
}
export interface FactsData {
  own: TrackedBrand | null
  totals: { claims: number; supported: number; contradicted: number; answers: number; contradictedClaims: number } | null
  weeks: { week: string; claims: number; supported: number; contradicted: number; answers: number }[]
  claims: ClaimRow[]
  facts: FactRow[]
}
interface EvidenceStatement {
  id: string; answerId: string; promptId: string; promptText: string; promptType: string; platform: string; at: string
  term: string; claim: string; quote: string; tone: number; verdict: string | null; factId: string | null
  /** Sample answers only: the full answer, since there is no stored body to fetch. */
  answerText?: string
}
export interface EvidenceSource { url: string; domain: string; title: string; sourceType: 'owned' | 'competitor' | 'earned'; answers: number; platforms: string[] }
export interface EvidenceData { terms: { id: string; text: string; occurrences: number }[]; statements: EvidenceStatement[]; sources: EvidenceSource[] }

// Hooks

export function perceptionOverviewQuery(f: PerceptionFilters, sampleMode: boolean) {
  const qs = rangeParams(f).toString()
  return queryOptions({
    queryKey: ['perception', 'overview', qs, sampleMode],
    queryFn: async ({ signal }) => (sampleMode
      ? sample<OverviewData>('perception.overview')
      : getData<OverviewData>(`${BASE}/overview?${qs}`, signal)),
    enabled: sampleMode || !!f.workspaceId,
    staleTime: STALE,
    placeholderData: keepPreviousData,
  })
}

export function usePerceptionOverview(f: PerceptionFilters) {
  const sampleMode = useSampleMode()
  return useQuery(perceptionOverviewQuery(f, sampleMode))
}

export function usePerceptionFacts(f: PerceptionFilters, opts: { verdict?: string; search?: string }) {
  const sp = rangeParams({ ...f, brandId: null })
  if (opts.verdict) sp.set('verdict', opts.verdict)
  if (opts.search) sp.set('search', opts.search)
  const qs = sp.toString()
  const sampleMode = useSampleMode()
  return useQuery({
    queryKey: ['perception', 'facts', qs, sampleMode],
    queryFn: async ({ signal }) => {
      if (!sampleMode) return getData<FactsData>(`${BASE}/facts?${qs}`, signal)
      return sample<FactsData>('perception.facts', opts.verdict, opts.search)
    },
    enabled: sampleMode || !!f.workspaceId,
    staleTime: STALE,
    placeholderData: keepPreviousData,
  })
}

export function usePerceptionEvidence(
  f: PerceptionFilters,
  target: { kind: 'attribute' | 'objection' | 'claim'; groupId?: string; claimKey?: string; label?: string } | null,
) {
  const sp = rangeParams(f)
  if (target) {
    sp.set('kind', target.kind)
    if (target.groupId) sp.set('group_id', target.groupId)
    if (target.claimKey) sp.set('claim_key', target.claimKey)
  }
  const qs = sp.toString()
  const sampleMode = useSampleMode()
  return useQuery({
    queryKey: ['perception', 'evidence', qs, sampleMode],
    queryFn: async ({ signal }) => (sampleMode
      ? sample<EvidenceData>('perception.evidence', target?.label ?? 'this')
      : getData<EvidenceData>(`${BASE}/evidence?${qs}`, signal)),
    enabled: (sampleMode || !!f.workspaceId) && !!target,
    staleTime: STALE,
  })
}

export interface PerceptionPromptRow {
  id: string; type: 'evaluate' | 'objection' | 'head_to_head' | 'best_for' | 'fact'; text: string
  subject_brand_id: string | null; rival_brand_id: string | null; group_id: string | null; fact_id: string | null
  origin: 'auto' | 'user'; enabled: boolean; last_run_at: string | null; created_at: string
  subject_name: string | null; rival_name: string | null; group_label: string | null
  stats: { answers: number; lastRun: string; platforms: string[]; statements: number; claims: number; contradicted: number } | null
}
export interface PromptsData { settings: Tables<'perception_settings'> | null; brands: TrackedBrand[]; prompts: PerceptionPromptRow[] }

export function usePerceptionPrompts(workspaceId?: string) {
  const sampleMode = useSampleMode()
  return useQuery({
    queryKey: ['perception', 'prompts', workspaceId, sampleMode],
    queryFn: async ({ signal }) => (sampleMode
      ? sample<PromptsData>('perception.prompts')
      : getData<PromptsData>(`${BASE}/prompts?workspace_id=${workspaceId}`, signal)),
    enabled: sampleMode || !!workspaceId,
    staleTime: 60_000,
  })
}

export interface GroupsData {
  groups: { id: string; label: string; origin: 'found' | 'target'; hidden: boolean; label_locked: boolean }[]
  terms: { id: string; text: string; group_id: string | null; occurrences: number; pinned: boolean }[]
}

export function usePerceptionGroups(workspaceId: string | undefined, kind: 'attribute' | 'objection', enabled = true) {
  const sampleMode = useSampleMode()
  return useQuery({
    queryKey: ['perception', 'groups', workspaceId, kind, sampleMode],
    queryFn: async ({ signal }) => (sampleMode
      ? sample<GroupsData>('perception.groups', kind)
      : getData<GroupsData>(`${BASE}/groups?workspace_id=${workspaceId}&kind=${kind}`, signal)),
    enabled: (sampleMode || !!workspaceId) && enabled,
    staleTime: 30_000,
  })
}

/** Every perception read, refetched after an edit. */
export function useInvalidatePerception() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['perception'] })
}
