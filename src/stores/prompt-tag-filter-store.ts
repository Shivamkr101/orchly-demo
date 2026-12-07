import { useMemo } from 'react'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

/**
 * The prompt scope filters (Tags, Branding, Intent), shared by AI Visibility and Shopping so the
 * choice follows you between them. Several values in one filter match prompts with ANY of them;
 * across filters a prompt must match all. Kept per workspace (tag ids are workspace-scoped) and
 * persisted for the browser session, so a reload keeps the view.
 */
interface PromptTagFilterStore {
  /** Tag ids per workspace. */
  byWorkspace: Record<string, string[]>
  brandingByWorkspace: Record<string, string[]>
  intentByWorkspace: Record<string, string[]>
  setTags: (workspaceId: string, tagIds: string[]) => void
  setBranding: (workspaceId: string, values: string[]) => void
  setIntent: (workspaceId: string, values: string[]) => void
}

export const usePromptTagFilterStore = create<PromptTagFilterStore>()(
  persist(
    (set) => ({
      byWorkspace: {},
      brandingByWorkspace: {},
      intentByWorkspace: {},
      setTags: (workspaceId, tagIds) =>
        set((s) => ({ byWorkspace: { ...s.byWorkspace, [workspaceId]: tagIds } })),
      setBranding: (workspaceId, values) =>
        set((s) => ({ brandingByWorkspace: { ...s.brandingByWorkspace, [workspaceId]: values } })),
      setIntent: (workspaceId, values) =>
        set((s) => ({ intentByWorkspace: { ...s.intentByWorkspace, [workspaceId]: values } })),
    }),
    { name: 'orchly-prompt-tag-filter', storage: createJSONStorage(() => sessionStorage) },
  ),
)

const NONE: string[] = []

/** Selected tags, branding and intent for a workspace, their setters, and the request params. */
export function usePromptTagFilter(workspaceId: string | null | undefined) {
  const tagIds = usePromptTagFilterStore((s) => (workspaceId ? s.byWorkspace[workspaceId] : undefined) ?? NONE)
  const branding = usePromptTagFilterStore((s) => (workspaceId ? s.brandingByWorkspace?.[workspaceId] : undefined) ?? NONE)
  const intent = usePromptTagFilterStore((s) => (workspaceId ? s.intentByWorkspace?.[workspaceId] : undefined) ?? NONE)
  const setTags = usePromptTagFilterStore((s) => s.setTags)
  const setBrandingFor = usePromptTagFilterStore((s) => s.setBranding)
  const setIntentFor = usePromptTagFilterStore((s) => s.setIntent)

  const scopeParams = useMemo(() => {
    const p: Record<string, string> = {}
    if (tagIds.length) p.tag_id = tagIds.join(',')
    if (branding.length) p.branding = branding.join(',')
    if (intent.length) p.intent = intent.join(',')
    return p
  }, [tagIds, branding, intent])

  return {
    tagIds,
    branding,
    intent,
    setTagIds: (ids: string[]) => workspaceId && setTags(workspaceId, ids),
    setBranding: (values: string[]) => workspaceId && setBrandingFor(workspaceId, values),
    setIntent: (values: string[]) => workspaceId && setIntentFor(workspaceId, values),
    /** Only the set filters: `tag_id`, `branding`, `intent` (csv each). */
    scopeParams,
    /** The same params as a stable query string (for query keys), or undefined when none is set. */
    scope: scopeToString(scopeParams),
  }
}

/** A stable query string for scope params, or undefined when empty. */
export function scopeToString(scopeParams: Record<string, string>): string | undefined {
  const qs = new URLSearchParams(scopeParams).toString()
  return qs || undefined
}

/** Adds the scope (from `scope` / `scopeToString`) to request params. */
export function appendPromptScope(params: URLSearchParams, scope: string | null | undefined) {
  if (!scope) return
  new URLSearchParams(scope).forEach((v, k) => params.set(k, v))
}
