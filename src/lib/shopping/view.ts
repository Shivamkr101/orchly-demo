/** Pure view helpers for the Shopping section (no React), so they can be tested in isolation. */

const SHOPPING_TABS = ['brands', 'merchants', 'products', 'prompts'] as const
export type ShoppingTab = (typeof SHOPPING_TABS)[number]

/** The tab in a Shopping path (/{slug}/shopping/{tab}); Brands for /shopping itself or anything unknown. */
export function tabFromPath(pathname: string | null | undefined): ShoppingTab {
  const seg = (pathname ?? '').split('/')[3]
  return (SHOPPING_TABS as readonly string[]).includes(seg) ? (seg as ShoppingTab) : 'brands'
}

/** Topic rail entries: topics with prompts in view first (with their counts), then the rest at zero. */
export function promptRail(rows: { topic_id: string; topic_name?: string }[], topics: { id: string; name: string }[]) {
  const byId = new Map<string, { id: string; name: string; promptCount: number }>()
  for (const r of rows) {
    const entry = byId.get(r.topic_id) ?? { id: r.topic_id, name: r.topic_name || 'Untitled topic', promptCount: 0 }
    entry.promptCount += 1
    byId.set(r.topic_id, entry)
  }
  for (const t of topics) if (!byId.has(t.id)) byId.set(t.id, { id: t.id, name: t.name, promptCount: 0 })
  return [...byId.values()]
}
