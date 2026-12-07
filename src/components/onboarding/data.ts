/**
 * Every browser-side Supabase read and write the onboarding wizard makes, in one place. The wizard
 * runs before the workspace exists, so these go through the signed-in user's RLS client; the
 * heavier saves (topics, competitors, scrape, discovery) already go through API routes.
 */
import { supabase } from '@/lib/supabase';
import { fromJson, toJson } from '@/lib/supabase/json';
import type { TablesInsert, TablesUpdate } from '@/types/database';
import type { OnboardingState } from './config';

// organization + membership

/** The user's first organization id. */
export async function fetchUserOrgId(userId: string): Promise<string | null> {
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .limit(1)
    .single();
  return data?.organization_id ?? null;
}

/** The user's organization with every onboarding column, for resuming the wizard. */
export async function fetchOnboardingOrg(userId: string) {
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id, organization:organizations(ai_onboarding_complete, onboarding_current_step, onboarding_state, company_name, company_url, company_size, user_role, discovery_source, discovery_platform, discovery_detail, agency_name, agency_website, user_type)')
    .eq('user_id', userId)
    .limit(1)
    .single();
  return data;
}

/** organizations.onboarding_state, parsed. Missing or unreadable reads as {}. */
export async function fetchOnboardingState(organizationId: string): Promise<OnboardingState> {
  const { data: org } = await supabase
    .from('organizations')
    .select('onboarding_state')
    .eq('id', organizationId)
    .single();
  return fromJson<OnboardingState>(org?.onboarding_state) ?? {};
}

/** Write the onboarding state (and optionally the numeric step) and stamp onboarding_updated_at. */
export async function writeOnboardingState(organizationId: string, state: OnboardingState, step?: number) {
  await supabase
    .from('organizations')
    .update({
      ...(step !== undefined ? { onboarding_current_step: step } : {}),
      onboarding_state: toJson(state),
      onboarding_updated_at: new Date().toISOString(),
    })
    .eq('id', organizationId);
}

export async function updateOrganization(organizationId: string, patch: TablesUpdate<'organizations'>) {
  return supabase
    .from('organizations')
    .update(patch)
    .eq('id', organizationId);
}

export async function createOrganization(row: { name: string; slug: string; created_by: string }): Promise<string | null> {
  const { data: newOrg } = await supabase
    .from('organizations')
    .insert(row)
    .select('id')
    .single();
  return newOrg?.id ?? null;
}

export async function addOrganizationAdmin(organizationId: string, userId: string) {
  await supabase.from('organization_members').insert({
    organization_id: organizationId,
    user_id: userId,
    role: 'admin',
    status: 'active',
    accepted_at: new Date().toISOString(),
  });
}

// subscription + plans

/** Whether the organization has an active or trialing subscription (status only). */
export async function fetchActiveSubscriptionStatus(organizationId: string) {
  const { data: subscription } = await supabase
    .from('organization_subscriptions')
    .select('status')
    .eq('org_id', organizationId)
    .in('status', ['active', 'trialing'])
    .maybeSingle();
  return subscription;
}

/** The organization's newest active or trialing subscription, with its plan. */
export async function fetchActiveSubscriptionWithPlan(organizationId: string) {
  const { data: subscription } = await supabase
    .from('organization_subscriptions')
    .select('*, plan:subscription_plan_base(*)')
    .eq('org_id', organizationId)
    .in('status', ['active', 'trialing'])
    .order('created_at', { ascending: false })
    .maybeSingle();
  return subscription;
}

export async function fetchPlanPrices() {
  const { data: prices } = await supabase
    .from('subscription_plan_prices')
    .select('billing_period, price_dollars, polar_product_id, plan:subscription_plan_base(name, monthly_credit_limit, ai_visibility_prompt_limit, max_keywords, tracked_pages_limit, brand_kit_limit, user_limit, website_limit, agency_pitches_limit)')
    .order('billing_period', { ascending: true });
  return prices;
}

// workspace

/** Slug of the organization's first workspace. */
export async function fetchFirstWorkspaceSlug(organizationId: string): Promise<string | null> {
  const { data: workspaces } = await supabase
    .from('workspaces')
    .select('slug')
    .eq('organization_id', organizationId)
    .limit(1)
    .single();
  return workspaces?.slug ?? null;
}

/** Id of the organization's first workspace. */
export async function fetchFirstWorkspaceId(organizationId: string): Promise<string | null> {
  const { data: wsData } = await supabase
    .from('workspaces')
    .select('id')
    .eq('organization_id', organizationId)
    .limit(1)
    .single();
  return wsData?.id ?? null;
}

/** The organization a workspace belongs to. */
export async function fetchWorkspaceOrgId(workspaceId: string, opts: { maybe?: boolean } = {}): Promise<string | null> {
  const q = supabase
    .from('workspaces')
    .select('organization_id')
    .eq('id', workspaceId);
  const { data } = opts.maybe ? await q.maybeSingle() : await q.single();
  return data?.organization_id ?? null;
}

/** Whether a workspace slug is taken (slugs are unique globally, not per organization). */
export async function workspaceSlugTaken(slug: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('workspaces')
    .select('id')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

/** Rename a workspace (and optionally re-slug it); returns the row, or null when the update failed. */
export async function renameWorkspace(workspaceId: string, patch: { name: string; slug?: string }) {
  const { data } = await supabase
    .from('workspaces')
    .update(patch)
    .eq('id', workspaceId)
    .select('id, slug')
    .single();
  return data as { id: string; slug: string } | null;
}

/** The user's first workspace, via their membership. */
export async function fetchUserWorkspace(userId: string) {
  const { data: rows } = await supabase
    .from('workspace_members')
    .select('workspace:workspaces(id, slug)')
    .eq('user_id', userId)
    .limit(1);
  return rows?.[0]?.workspace ?? undefined;
}

// brand profile + competitors

export async function upsertBrandProfile(row: TablesInsert<'brand_profiles'>) {
  return supabase
    .from('brand_profiles')
    .upsert(row, { onConflict: 'workspace_id' });
}

export async function fetchBrandMarket(workspaceId: string) {
  const { data: bpData } = await supabase
    .from('brand_profiles')
    .select('primary_market, primary_language')
    .eq('workspace_id', workspaceId)
    .single();
  return bpData;
}

export async function fetchActiveCompetitors(workspaceId: string) {
  return supabase
    .from('ai_competitors')
    .select('name, domain, website')
    .eq('workspace_id', workspaceId)
    .eq('is_active', true);
}

// Google Search Console

/** The workspace's active Search Console connection id. */
export async function fetchActiveGscConnectionId(workspaceId: string, opts: { maybe?: boolean } = {}): Promise<string | null> {
  const q = supabase
    .from('connections')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'google_search_console')
    .eq('is_active', true);
  const { data } = opts.maybe ? await q.maybeSingle() : await q.single();
  return data?.id ?? null;
}

/** One primary site per workspace: clear then insert (matches Settings' behaviour). */
export async function replaceGscSiteConfig(workspaceId: string, siteUrl: string, connectionId: string) {
  await supabase.from('gsc_site_configs').delete().eq('workspace_id', workspaceId);
  await supabase.from('gsc_site_configs').insert({
    workspace_id: workspaceId,
    site_url: siteUrl,
    connection_id: connectionId,
  });
}

/** The workspace's first saved GSC site, if any. */
export async function fetchFirstGscSite(workspaceId: string): Promise<string | null> {
  const { data: existingConfig } = await supabase
    .from('gsc_site_configs')
    .select('site_url')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  return existingConfig?.site_url ?? null;
}
