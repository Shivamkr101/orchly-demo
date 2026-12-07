/**
 * The server's Supabase key, which bypasses row-level security: the secret key (`sb_secret_…`, what
 * Supabase's Vercel integration sets), or the legacy service-role key. Server code only.
 */
export function supabaseSecretKey(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim() || undefined;
}
