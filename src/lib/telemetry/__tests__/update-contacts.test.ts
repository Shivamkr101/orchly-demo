import { describe, expect, it } from 'vitest';
import { updateContactSchema, updateSubscriptionSchema } from '../update-contacts';

const installId = '6f1c2e9a-8b7d-4c3e-9f2a-1b0c9d8e7f6a';

describe('update contacts', () => {
  it('normalises the address and treats a blank company as none', () => {
    expect(updateContactSchema.parse({ email: ' Ops@Example.COM ', company: '  ' })).toEqual({ email: 'ops@example.com', company: null });
    expect(updateContactSchema.parse({ email: 'ops@example.com' })).toEqual({ email: 'ops@example.com', company: null });
    expect(updateContactSchema.parse({ email: 'ops@example.com', company: ' Acme ' }).company).toBe('Acme');
  });

  it('refuses what is not an address', () => {
    expect(updateContactSchema.safeParse({ email: 'not an email' }).success).toBe(false);
    expect(updateContactSchema.safeParse({ email: '' }).success).toBe(false);
  });

  it('accepts only the contact and the install id on Orchly Cloud', () => {
    const parsed = updateSubscriptionSchema.parse({ install_id: installId, email: 'ops@example.com', workspaces: 3 });
    expect(Object.keys(parsed).sort()).toEqual(['company', 'email', 'install_id']);
    expect(updateSubscriptionSchema.safeParse({ install_id: 'nope', email: 'ops@example.com' }).success).toBe(false);
  });
});
