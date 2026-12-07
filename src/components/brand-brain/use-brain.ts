'use client';

/**
 * The Brand Brain page's data: one request for everything (GET /api/brain), cached per workspace, so
 * moving between sections is instant. Edits update the cache first and reconcile with the server
 * after, so the page never waits on a round trip to show a change.
 */
import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast'
import type { BrainGroup, BrainItem, BrainSection } from '@/lib/brain/types';
import { sample, useSampleMode } from '@/lib/edition/sample';
import { sampleReadOnly } from '@/components/sample-read-only';

export interface BrainProfileRow {
  brand_name: string | null;
  brand_url: string | null;
  primary_market: string | null;
  primary_language: string | null;
  about_the_brand: string | null;
  writing_style: string | null;
  brand_colors: { name?: string; hex: string }[] | null;
  aliases: string[] | null;
  alias_domains: string[] | null;
  image_style_guide: string | null;
  logo_url: string | null;
  icon_url: string | null;
  brand_fonts: { heading: string; body: string } | null;
  cover_image_refs: unknown[] | null;
  /** What the business sells, to whom and where (src/lib/brand/business-profile.ts). Drafted by the content plan, editable here. */
  business_profile: import('@/lib/brand/business-profile').BusinessProfile | null;
}

export interface BrainFileRow { id: string; name: string; type: string; url: string | null; status: string; error: string | null; chunk_count: number; facts_drafted: number; file_size: number | null; created_at: string }

export interface BrainData {
  items: BrainItem[];
  groups: BrainGroup[];
  files: BrainFileRow[];
  profile: BrainProfileRow | null;
  competitors: number;
}

const key = (workspaceId: string) => ['brand-brain', workspaceId];

async function call<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const json: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error || 'Something went wrong');
  return json as T;
}

export function useBrain(workspaceId: string | undefined) {
  const qc = useQueryClient();
  const sampleMode = useSampleMode();
  // Sample answers live under their own key, so they never mix with the real cache.
  const query = useQuery({
    queryKey: sampleMode ? ['brand-brain', 'sample'] : key(workspaceId ?? ''),
    queryFn: () => (sampleMode ? sample<BrainData>('brand-brain.brain') : call<BrainData>(`/api/brain?workspace_id=${workspaceId}`)),
    enabled: !!workspaceId,
    staleTime: 30_000,
  });

  const patchCache = useCallback((fn: (d: BrainData) => BrainData) => {
    if (!workspaceId) return;
    qc.setQueryData<BrainData>(key(workspaceId), (d) => (d ? fn(d) : d));
  }, [qc, workspaceId]);
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: key(workspaceId ?? '') }), [qc, workspaceId]);
  const fail = useCallback((e: unknown) => {
    toast.error((e as Error).message || 'Could not save');
    void refresh();
  }, [refresh]);

  const actions = useMemo(() => ({
    refresh,

    async addItems(items: { section?: BrainSection | null; content: string; group?: string | null; kind?: 'fact' | 'guideline'; personal?: boolean; review_at?: string }[]) {
      try {
        const r = await call<{ added: BrainItem[]; duplicates: { content: string; existing: string }[] }>('/api/brain', { method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, items }) });
        if (r.duplicates.length) toast(r.duplicates.length === 1 ? 'Already known' : `${r.duplicates.length} already known`, { description: r.duplicates[0].existing.slice(0, 140) });
        await refresh();
        return r;
      } catch (e) { fail(e); return null; }
    },

    async updateItem(id: string, patch: Partial<Pick<BrainItem, 'content' | 'section' | 'group_id' | 'status' | 'fact_check' | 'review_at' | 'sort' | 'kind'>> & { group?: string | null }) {
      patchCache((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...patch } as BrainItem : i)) }));
      try {
        const r = await call<{ item: BrainItem }>(`/api/brain/items/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
        patchCache((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? r.item : i)) }));
        if (patch.group !== undefined) await refresh();
      } catch (e) { fail(e); }
    },

    async removeItem(id: string) {
      patchCache((d) => ({ ...d, items: d.items.filter((i) => i.id !== id) }));
      try { await call(`/api/brain/items/${id}`, { method: 'DELETE' }); } catch (e) { fail(e); }
    },

    async resolve(id: string, action: 'keep' | 'keep_both' | 'dismiss') {
      patchCache((d) => {
        const item = d.items.find((i) => i.id === id);
        let items = action === 'dismiss' ? d.items.filter((i) => i.id !== id) : d.items.map((i) => (i.id === id ? { ...i, status: 'active', conflicts_with: null } as BrainItem : i));
        if (action === 'keep' && item?.conflicts_with) items = items.filter((i) => i.id !== item.conflicts_with);
        return { ...d, items };
      });
      try { await call(`/api/brain/items/${id}/resolve`, { method: 'POST', body: JSON.stringify({ action }) }); } catch (e) { fail(e); }
    },

    async resolveAll(source: { file_id?: string; url?: string; ids?: string[] }, action: 'keep' | 'dismiss') {
      if (source.ids) {
        const ids = new Set(source.ids);
        patchCache((d) => ({ ...d, items: action === 'dismiss' ? d.items.filter((i) => !ids.has(i.id)) : d.items.map((i) => (ids.has(i.id) ? { ...i, status: 'active' } as BrainItem : i)) }));
      }
      try {
        await call('/api/brain/review', { method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, ...source, action }) });
        await refresh();
      } catch (e) { fail(e); }
    },

    async createGroup(section: BrainSection, name: string) {
      try {
        const r = await call<{ group: BrainGroup }>('/api/brain/groups', { method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, section, name }) });
        patchCache((d) => ({ ...d, groups: [...d.groups, r.group] }));
        return r.group;
      } catch (e) { fail(e); return null; }
    },

    async renameGroup(id: string, name: string) {
      patchCache((d) => ({ ...d, groups: d.groups.map((g) => (g.id === id ? { ...g, name } : g)) }));
      try { await call(`/api/brain/groups/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }); } catch (e) { fail(e); }
    },

    async deleteGroup(id: string) {
      patchCache((d) => ({ ...d, groups: d.groups.filter((g) => g.id !== id), items: d.items.map((i) => (i.group_id === id ? { ...i, group_id: null } : i)) }));
      try { await call(`/api/brain/groups/${id}`, { method: 'DELETE' }); } catch (e) { fail(e); }
    },

    async saveProfile(patch: Partial<BrainProfileRow>) {
      patchCache((d) => ({ ...d, profile: { ...(d.profile ?? {} as BrainProfileRow), ...patch } }));
      try { await call('/api/brand-profile', { method: 'PUT', body: JSON.stringify({ workspace_id: workspaceId, ...patch }) }); } catch (e) { fail(e); }
    },

    async addPriorities(text: string) {
      try {
        await call('/api/brain/strategy', { method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, text }) });
        await refresh();
        return true;
      } catch (e) { fail(e); return false; }
    },

    async addFile(file: { name: string; text: string; type: string; size: number }) {
      const r = await call<{ file: BrainFileRow }>('/api/brain/files', { method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, ...file }) });
      patchCache((d) => ({ ...d, files: [r.file, ...d.files] }));
      return r.file;
    },

    async addLink(url: string) {
      try {
        await call('/api/brain/files', { method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, url }) });
        await refresh();
        return true;
      } catch (e) { fail(e); return false; }
    },

    async removeFile(id: string) {
      patchCache((d) => ({ ...d, files: d.files.filter((f) => f.id !== id), items: d.items.filter((i) => !(i.status === 'review' && i.source_ref?.file_id === id)) }));
      try { await call(`/api/brain/files/${id}`, { method: 'DELETE' }); } catch (e) { fail(e); }
    },
  }), [workspaceId, patchCache, refresh, fail]);

  // Sample answers are read-only: every write says so and changes nothing, with the same return shapes.
  const readOnlyActions = useMemo((): typeof actions => {
    const blocked = <T,>(value: T) => async (..._args: unknown[]) => { sampleReadOnly('Brand Brain'); return value; };
    return {
      refresh: async () => {},
      addItems: blocked(null),
      updateItem: blocked(undefined),
      removeItem: blocked(undefined),
      resolve: blocked(undefined),
      resolveAll: blocked(undefined),
      createGroup: blocked(null),
      renameGroup: blocked(undefined),
      deleteGroup: blocked(undefined),
      saveProfile: blocked(undefined),
      addPriorities: blocked(false),
      async addFile() { sampleReadOnly('Brand Brain'); throw new Error('Brand Brain is read-only while sample data is shown.'); },
      addLink: blocked(false),
      removeFile: blocked(undefined),
    };
  }, []);

  return { ...query, data: query.data, ...(sampleMode ? readOnlyActions : actions) };
}

export type BrainApi = ReturnType<typeof useBrain>;
