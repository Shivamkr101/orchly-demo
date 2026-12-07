/**
 * Who may sign up to this install. A self-hosted install (it has an instance_settings row) has an
 * owner, its first account, and takes new accounts by invitation unless the owner opens signups; the
 * database enforces it (supabase/migrations/*_instance_owner_and_signup.sql). Orchly Cloud has no
 * row: signups are open and there is no owner.
 */
import type { Db } from '@/lib/supabase/db';

export interface SignupPolicy {
  /** False when only invited addresses can create an account. */
  open: boolean;
  ownerUserId: string | null;
}

export async function signupPolicy(db: Db): Promise<SignupPolicy> {
  const { data, error } = await db.from('instance_settings').select('owner_user_id, open_signup').eq('id', true).maybeSingle();
  if (error) throw error;
  if (!data) return { open: true, ownerUserId: null };
  return { open: !data.owner_user_id || data.open_signup, ownerUserId: data.owner_user_id };
}

export async function setOpenSignup(db: Db, open: boolean): Promise<void> {
  const { error } = await db.from('instance_settings').update({ open_signup: open }).eq('id', true);
  if (error) throw error;
}
