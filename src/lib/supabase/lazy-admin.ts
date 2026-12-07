import { publicEnv } from '@/lib/public-env';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { supabaseSecretKey } from './secret-key';

let supabaseAdminInstance: SupabaseClient<Database> | null = null;

/**
 * Get a lazy-initialized Supabase admin client
 * This avoids build-time errors when env vars aren't available
 */
export function getSupabaseAdmin(): SupabaseClient<Database> {
  if (!supabaseAdminInstance) {
    const key = supabaseSecretKey();
    if (!publicEnv().supabaseUrl || !key) {
      throw new Error('Supabase credentials not configured');
    }
    supabaseAdminInstance = createClient<Database>(
      publicEnv().supabaseUrl,
      key,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
  }
  return supabaseAdminInstance;
}

