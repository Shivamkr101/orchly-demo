/** A topic as /api/ai-visibility/topics lists it; sample answers add the competitor list. */
export interface SectionTopic {
  id: string
  name: string
  workspace_id?: string
  prompt_count?: number
  primary_brand?: string | null
  primary_brand_name?: string | null
  primary_brand_domain?: string | null
  competitor_brands?: { name: string; domain?: string }[] | null
}
