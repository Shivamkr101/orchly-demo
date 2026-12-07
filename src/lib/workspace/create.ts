/**
 * Create a workspace in the browser, as the signed-in person, and make them its admin (Add workspace
 * dialog, and onboarding when signup left none). It runs under their own session on purpose: the
 * insert triggers read auth.uid() for created_by and the plan's website limit, RLS allows only org
 * admins, and a refusal surfaces the database's own sentence ("Your plan allows 1 website. ...").
 */
import { supabase } from '@/lib/supabase';
import type { Tables } from '@/types/database';

export async function createWorkspaceAsAdmin(row: { name: string; slug: string; organizationId: string; userId: string }): Promise<Tables<'workspaces'>> {
  const { data: workspace, error } = await supabase
    .from('workspaces')
    .insert({ name: row.name, slug: row.slug, organization_id: row.organizationId })
    .select('*')
    .single();
  if (error || !workspace) throw new Error(error?.message || 'The workspace could not be created.');

  const { error: memberError } = await supabase
    .from('workspace_members')
    .insert({ workspace_id: workspace.id, user_id: row.userId, role: 'admin' });
  if (memberError) throw new Error(memberError.message);
  return workspace;
}
