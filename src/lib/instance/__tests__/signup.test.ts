import { describe, expect, it } from 'vitest';
import { fakeSupabase } from '@/lib/__tests__/fake-supabase';
import type { Db } from '@/lib/supabase/db';
import { signupPolicy } from '../signup';

const policyFor = (row: unknown) => signupPolicy(fakeSupabase(() => ({ data: row })).client as unknown as Db);

describe('signupPolicy', () => {
  it('is open with no owner on Orchly Cloud, which has no instance_settings row', async () => {
    expect(await policyFor(null)).toEqual({ open: true, ownerUserId: null });
  });

  it('is open on a fresh self-hosted install until its first account claims it', async () => {
    expect(await policyFor({ owner_user_id: null, open_signup: false })).toEqual({ open: true, ownerUserId: null });
  });

  it('is invite-only once owned, unless the owner opened it', async () => {
    expect(await policyFor({ owner_user_id: 'u1', open_signup: false })).toEqual({ open: false, ownerUserId: 'u1' });
    expect(await policyFor({ owner_user_id: 'u1', open_signup: true })).toEqual({ open: true, ownerUserId: 'u1' });
  });
});
