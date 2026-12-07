export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  avatar_url?: string | null;
  organization_id?: string | null;
  created_at: string | null;
  updated_at: string | null;
  // Brand fields are sourced from brand_profiles and merged onto the workspace
  // object by the workspaceStore. They are not real columns on `workspaces`.
  primary_brand_name?: string | null;
  primary_brand_domain?: string | null;
  company_url?: string | null;
  primary_market?: string | null;
  primary_language?: string | null;
}
