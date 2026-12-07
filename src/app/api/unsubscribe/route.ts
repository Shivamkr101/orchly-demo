/**
 * GET /api/unsubscribe?token=  the unsubscribe link in snapshot emails. Public: the token, unique to
 * one email_preferences row, is the credential. Redirects to /unsubscribe with the outcome.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdmin } from '@/lib/supabase/lazy-admin';
import { log } from '@/lib/log';
import { route } from '@/lib/route';

export const GET = route({
  access: 'public', query: z.object({ token: z.string().min(1).optional().catch(undefined) }),
}, async ({ req, query: { token } }) => {
  const done = (outcome: string) => NextResponse.redirect(new URL(`/unsubscribe?${outcome}`, req.url));
  if (!token) return done('error=invalid_token');

  const db = getSupabaseAdmin();
  const { data: pref } = await db.from('email_preferences').select('email').eq('unsubscribe_token', token).maybeSingle();
  if (!pref) return done('error=invalid_token');

  const now = new Date().toISOString();
  const { error } = await db
    .from('email_preferences')
    .update({
      snapshot_emails_enabled: false,
      daily_snapshot_enabled: false,
      monthly_snapshot_enabled: false,
      unsubscribed_at: now,
      updated_at: now,
    })
    .eq('email', pref.email);
  if (error) {
    void log.error('Unsubscribe update failed', error);
    return done('error=update_failed');
  }
  return done('success=true');
});
