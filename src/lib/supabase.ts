import { createBrowserClient } from '@supabase/ssr';
import posthog from 'posthog-js';
import type { Database, TablesUpdate } from '@/types/database';
import { clearPersistedQueries } from './query-persist';
import { appUrl } from '@/lib/app-url';
import { publicEnv } from '@/lib/public-env';

type BrowserClient = ReturnType<typeof createBrowserClient<Database>>;

let client: BrowserClient | null = null;

// The SSR browser client keeps the session in cookies, so API routes can read it.
function browserClient(): BrowserClient {
  if (client) return client;
  const { supabaseUrl, supabaseKey } = publicEnv();
  if (!supabaseUrl || !supabaseKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY) must be set. See .env.example.');
  }
  client = createBrowserClient<Database>(supabaseUrl, supabaseKey);
  return client;
}

/**
 * Created on first use, not at import: a build without the Supabase values (Cloudflare passes them
 * to the Worker only at run time) still prerenders the pages that import this module.
 */
export const supabase = new Proxy({} as BrowserClient, {
  get(_target, prop) {
    const real = browserClient();
    const value = Reflect.get(real, prop, real);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});

// Auth helpers
export const signIn = async (email: string, password: string) => {
  return await supabase.auth.signInWithPassword({ email, password });
};

/** `next`: where the confirmation link lands once the address is confirmed (a same-origin path). */
export const signUp = async (email: string, password: string, fullName: string, next = '/') => {
  return await supabase.auth.signUp({ 
    email, 
    password,
    options: {
      data: {
        full_name: fullName
      },
      emailRedirectTo: `${typeof window !== 'undefined' ? window.location.origin : appUrl()}/auth/confirm?next=${encodeURIComponent(next)}`
    }
  });
};

// Google sign-in.
// Production uses Orchly's own routes so Google's consent screen names app.orchly.ai rather than the
// Supabase project host; /api/auth/google/start binds the OAuth state and a PKCE verifier to this
// browser in a signed cookie, and /auth-callback redeems the code only when they match
// (src/lib/auth/google-signin.ts). Localhost uses Supabase's own flow.
export const signInWithGoogle = async () => {
  const isLocalhost = typeof window !== 'undefined' && window.location.hostname === 'localhost'

  if (isLocalhost) {
    return supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/oauth-callback`,
      },
    })
  }

  const url = '/api/auth/google/start'
  window.location.href = url
  return { data: { provider: 'google', url }, error: null }
};

export const signOut = async () => {
  // Cleared here as well as on the SIGNED_OUT event: sign-out redirects immediately afterwards, and
  // the event listener can lose that race.
  clearPersistedQueries();
  return await supabase.auth.signOut();
};

export const createSitemapConfig = async (
  workspaceId: string,
  options: {
    sitemap_url: string;
    include_patterns?: string[];
    exclude_patterns?: string[];
    sync_frequency?: 'weekly' | 'monthly' | 'manual';
  }
) => {
  const result = await supabase
    .from('sitemap_configs')
    .insert({
      workspace_id: workspaceId,
      sitemap_url: options.sitemap_url,
      include_patterns: options.include_patterns || [],
      exclude_patterns: options.exclude_patterns || [],
      sync_frequency: options.sync_frequency || 'monthly',
      sync_enabled: true
    })
    .select()
    .single();

  // Automatically trigger immediate sync for new sitemap configs
  if (result.data && !result.error) {
    // Trigger sync in background (don't wait for it to complete)
    triggerImmediateSitemapSync(
      result.data.id,
      result.data.sitemap_url,
      workspaceId,
      {
        includePatterns: options.include_patterns,
        excludePatterns: options.exclude_patterns
      }
    ).catch((error: unknown) => {
      // The config is saved either way; the scheduled sync picks it up later.
      posthog.captureException(error, { source: 'sitemap-sync' });
    });
  }

  return result;
};

export const getSitemapByWorkspace = async (workspaceId: string) => {
  return await supabase
    .from('sitemap_configs')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
};

export const updateSitemapConfig = async (
  configId: string,
  updates: {
    sitemap_url?: string;
    include_patterns?: string[];
    exclude_patterns?: string[];
    sync_frequency?: 'weekly' | 'monthly' | 'manual';
    sync_enabled?: boolean;
  }
) => {
  const updateData: TablesUpdate<'sitemap_configs'> = {};
  
  if (updates.sitemap_url) updateData.sitemap_url = updates.sitemap_url;
  if (updates.include_patterns) updateData.include_patterns = updates.include_patterns;
  if (updates.exclude_patterns) updateData.exclude_patterns = updates.exclude_patterns;
  if (updates.sync_frequency) updateData.sync_frequency = updates.sync_frequency;
  if (updates.sync_enabled !== undefined) updateData.sync_enabled = updates.sync_enabled;

  return await supabase
    .from('sitemap_configs')
    .update(updateData)
    .eq('id', configId)
    .select()
    .single();
};

export const deleteSitemapConfig = async (configId: string) => {
  return await supabase
    .from('sitemap_configs')
    .delete()
    .eq('id', configId);
};

// Trigger an immediate sitemap sync: queue the job, then hand it to the server (Inngest run)
export const triggerImmediateSitemapSync = async (
  sitemapConfigId: string,
  _sitemapUrl: string,
  workspaceId: string,
  _options?: {
    includePatterns?: string[];
    excludePatterns?: string[];
  }
) => {
  try {
    const { data: jobId, error: queueError } = await supabase.rpc('queue_sitemap_sync_job', {
      p_sitemap_config_id: sitemapConfigId,
      p_job_type: 'full_sync',
      p_priority: 10 // High priority for immediate syncs
    });

    if (queueError) {
      throw queueError;
    }

    // The server checks membership and ownership of the job, then runs it in the background. URL
    // and patterns are read from the stored config there.
    const response = await fetch('/api/sitemap/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId, sitemapConfigId, workspaceId })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to trigger sitemap sync');
    }

    return { data: jobId, error: null };
  } catch (error) {
    return { data: null, error };
  }
};

// Document processing runs in database triggers and pg_cron, not on the client.

// Team invitation system uses:
// - send-team-invitation edge function for sending invitations
// - organization_members table with status field for tracking
// - handle_new_user() database function for automatic acceptance
// - Single-table approach for better data consistency

/** Upload a grid cell or document attachment and return its public URL. */
export const uploadGridImage = async (
  file: File,
  workspaceId: string,
  onProgress?: (progress: number) => void
): Promise<string> => {
  const fileExt = file.name.split('.').pop();
  const timestamp = new Date().toISOString().replace(/[-:.]/g, '');
  const randomId = Math.random().toString(36).substring(2, 10);
  const safeFileName = file.name.replace(/[^a-zA-Z0-9.]/g, '_').substring(0, 50);
  const fileName = `${timestamp}_${randomId}_${safeFileName}.${fileExt}`;
  
  const date = new Date();
  const year = date.getFullYear();
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  
  const filePath = `grid-attachments/${workspaceId}/${year}/${month}/${fileName}`;

  if (file.size > 2 * 1024 * 1024) {
    throw new Error("File size exceeds 2MB limit");
  }

  const contentType = file.type || 'image/jpeg';
  
  const { error: uploadError } = await supabase.storage
    .from('attachments')
    .upload(filePath, file, {
      cacheControl: '31536000',
      upsert: false,
      contentType: contentType,
      duplex: 'half',
    });

  if (uploadError) throw uploadError;

  const { data: { publicUrl } } = supabase.storage
    .from('attachments')
    .getPublicUrl(filePath);

  return publicUrl;
};
