import { create } from 'zustand';
import { Workspace } from '../types';
import type { Tables } from '../types/database';
import { supabase } from '../lib/supabase';
import { useAuthStore } from './auth-store';

/** A workspace_members row with its profile, as loadMembers selects it. */
type BrandSummary = Pick<Tables<'brand_profiles'>, 'workspace_id' | 'brand_name' | 'brand_url' | 'primary_market' | 'primary_language'>;

type WorkspaceMemberRow = Tables<'workspace_members'> & { user: Tables<'profiles'> | null };

interface WorkspaceState {
  currentWorkspace: Workspace | null;
  workspaces: Workspace[];
  members: WorkspaceMemberRow[];
  loading: boolean;
  /** Set when every load attempt failed — pages surface this with a Retry instead of a forever-spinner. */
  error: string | null;
  _loadingPromise: Promise<void> | null; // Dedup guard
  setCurrentWorkspace: (workspace: Workspace | null) => void;
  /** Apply a saved change to the loaded workspace, so the sidebar and switcher show it at once. */
  patchWorkspace: (id: string, patch: Partial<Pick<Workspace, 'name' | 'slug' | 'avatar_url'>>) => void;
  loadWorkspaces: () => Promise<void>;
  loadMembers: (workspaceId: string) => Promise<void>;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  currentWorkspace: null,
  workspaces: [],
  members: [],
  loading: false,
  error: null,
  _loadingPromise: null,

  setCurrentWorkspace: (workspace) => {
    set({ currentWorkspace: workspace });
    // Don't auto-load members — lazy load when needed
  },

  patchWorkspace: (id, patch) => {
    const { workspaces, currentWorkspace } = get();
    set({
      workspaces: workspaces.map((w) => (w.id === id ? { ...w, ...patch } : w)),
      currentWorkspace: currentWorkspace?.id === id ? { ...currentWorkspace, ...patch } : currentWorkspace,
    });
  },

  loadWorkspaces: async () => {
    // Dedup: if already loading, return the existing promise
    const existing = get()._loadingPromise;
    if (existing) return existing;

    // Skip if already loaded
    if (get().workspaces.length > 0) {
      set({ loading: false });
      return;
    }

    const promise = (async () => {
      set({ loading: true, error: null });

      // Use AuthStore's user instead of making another getUser() call
      const user = useAuthStore.getState().user;
      if (!user) {
        set({ workspaces: [], loading: false, _loadingPromise: null });
        return;
      }

      // One full fetch attempt. Returns the workspace list on success, or null to signal a
      // TRANSIENT failure (network/RLS race) that should be retried — distinct from a genuine
      // empty result ([]), which must NOT be retried.
      const fetchOnce = async (): Promise<Workspace[] | null> => {
        const { data: orgMemberships, error: orgError } = await supabase
          .from('organization_members')
          .select(`organization_id, role, organizations ( id, name, slug, description, avatar_url )`)
          .eq('user_id', user.id);

        if (orgError) return null;                 // transient → retry
        if (!orgMemberships?.length) return [];    // genuinely no orgs

        const orgIds = orgMemberships.map((m) => m.organization_id).filter((id): id is string => id !== null);

        const workspacesResult = await supabase
          .from('workspaces')
          .select(`*, workspace_members!inner (user_id, role)`)
          .in('organization_id', orgIds)
          .eq('workspace_members.user_id', user.id);

        if (workspacesResult.error) return null;   // transient → retry

        const workspaces = workspacesResult.data || [];

        const brandProfileMap = new Map<string, BrandSummary>();
        const workspaceIds = workspaces.map((w) => w.id);
        if (workspaceIds.length > 0) {
          const { data: brandProfiles } = await supabase
            .from('brand_profiles')
            .select('workspace_id, brand_name, brand_url, primary_market, primary_language')
            .in('workspace_id', workspaceIds);
          (brandProfiles || []).forEach((bp) => brandProfileMap.set(bp.workspace_id, bp));
        }

        return workspaces.map((ws): Workspace => {
          const bp = brandProfileMap.get(ws.id);
          return {
            ...ws,
            primary_brand_name: bp?.brand_name ?? null,
            primary_brand_domain: bp?.brand_url ?? null,
            company_url: bp?.brand_url ?? null,
            primary_market: bp?.primary_market ?? null,
            primary_language: bp?.primary_language ?? null,
          };
        });
      };

      // Retry transient failures. Safari can drop a reused keep-alive connection mid-request
      // (-1005 "network connection was lost"); without this, a single dropped fetch left
      // workspaces empty with no retry, surfacing as a blank sidebar + "workspace not found"
      // on save until a manual refresh.
      let workspaceList: Workspace[] | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          workspaceList = await fetchOnce();
        } catch {
          // A thrown fetch is as transient as an error result: retried below, then surfaced as `error`.
          workspaceList = null;
        }
        if (workspaceList !== null) break;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }

      // All attempts failed: keep whatever we had (don't clobber a good list to []), clear the
      // loading + dedup guards so a subsequent call can retry, and surface a terminal error so
      // pages can show Retry instead of spinning forever.
      if (workspaceList === null) {
        set({
          loading: false,
          _loadingPromise: null,
          error: get().workspaces.length ? null : 'We couldn’t load your workspaces. Check your connection and try again.',
        });
        return;
      }

      const updates: Partial<WorkspaceState> = { workspaces: workspaceList, loading: false, _loadingPromise: null };
      // Self-heal: if nothing is selected and there's exactly one workspace, select it so the
      // sidebar + onboarding saves don't depend on page/layout selection timing. (Multi-workspace
      // selection stays owned by the route/layout, so this never picks the wrong one.)
      if (!get().currentWorkspace && workspaceList.length === 1) {
        updates.currentWorkspace = workspaceList[0];
      }
      set(updates);
    })();

    set({ _loadingPromise: promise });
    return promise;
  },

  loadMembers: async (workspaceId: string) => {
    try {
      const { data, error } = await supabase
        .from('workspace_members')
        .select(`*, user:profiles (*)`)
        .eq('workspace_id', workspaceId);

      if (error) {
        set({ members: [] });
        return;
      }
      set({ members: data || [] });
    } catch {
      // Same as an error result: an empty member list, which the members page shows as such.
      set({ members: [] });
    }
  }
}));
