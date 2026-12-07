import { getSupabaseAdmin } from './lazy-admin';

/** One cheap query that proves Supabase answers with the server's key. Throws when it does not. */
export async function supabaseCheck(timeoutMs: number): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from('workspaces')
    .select('id', { head: true })
    .limit(1)
    .abortSignal(AbortSignal.timeout(timeoutMs));
  if (error) throw new Error(error.message);
}
