'use client';

import React from 'react';
import { supabase } from '@/lib/supabase';
import { useIsAppOwner } from '@/hooks/useIsAppOwner';
import { normaliseTotpCode, twoFactorState, verifiedTotpFactors, type TwoFactorState } from '@/lib/auth/mfa-status';
import { SettingsField, SettingsSection } from './SettingsLayout';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toast';

interface Enrollment {
  factorId: string;
  qr: string;
  secret: string;
}

/**
 * Two-factor sign-in (TOTP) for app owners. Admin routes (impersonation) require an aal2 session
 * once a factor is enrolled (lib/admin/impersonation.ts); this is where the factor is enrolled and
 * where a session steps up to aal2. Shown to app owners only.
 */
export function TwoFactorSettings() {
  const { isAppOwner } = useIsAppOwner();
  if (!isAppOwner) return null;
  return <TwoFactorCard />;
}

function TwoFactorCard() {
  const confirm = useConfirm();
  const [state, setState] = React.useState<TwoFactorState | null>(null);
  const [factorId, setFactorId] = React.useState<string | null>(null);
  const [enrollment, setEnrollment] = React.useState<Enrollment | null>(null);
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    const [{ data: factors }, { data: aal }] = await Promise.all([
      supabase.auth.mfa.listFactors(),
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    ]);
    const all = (factors?.all ?? []) as Array<{ id: string; factor_type?: string; status?: string }>;
    setFactorId(verifiedTotpFactors(all)[0]?.id ?? null);
    setState(twoFactorState(all, aal));
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  const startEnroll = async () => {
    setBusy(true);
    try {
      // An abandoned enrollment leaves an unverified factor behind; clear it so a new one can start.
      const { data: factors } = await supabase.auth.mfa.listFactors();
      for (const f of (factors?.all ?? []) as Array<{ id: string; status?: string }>) {
        if (f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app' });
      if (error || !data) throw error ?? new Error('Could not start enrollment');
      setEnrollment({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
      setCode('');
    } catch (e) {
      toast.error('Could not start two-factor setup', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const verify = async (id: string) => {
    const totp = normaliseTotpCode(code);
    if (!totp) {
      toast.error('Enter the 6-digit code from your authenticator app');
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: id, code: totp });
      if (error) throw error;
      setEnrollment(null);
      setCode('');
      toast(enrollment ? 'Two-factor sign-in is on' : 'Verified for this session');
      await load();
    } catch (e) {
      toast.error('That code did not work', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    if (!factorId) return;
    const ok = await confirm({
      title: 'Turn off two-factor sign-in?',
      description: 'Admin actions will accept a password-only session again.',
      action: 'Turn off',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) throw error;
      toast('Two-factor sign-in is off');
      await load();
    } catch (e) {
      toast.error('Could not turn it off', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const codeInput = (
    <Input
      value={code}
      onChange={(e) => setCode(e.target.value)}
      placeholder="123456"
      inputMode="numeric"
      autoComplete="one-time-code"
      className="sm:w-32"
    />
  );

  return (
    <SettingsSection title="Two-factor sign-in" description="Required for admin actions once it is on.">
      <Card>
        {state === null && <SettingsField label="Authenticator app" description="Checking..." />}

        {state === 'off' && !enrollment && (
          <SettingsField label="Authenticator app" description="Use a code from an authenticator app as well as your password.">
            <Button onClick={startEnroll} loading={busy}>Set up</Button>
          </SettingsField>
        )}

        {enrollment && (
          <>
            <SettingsField
              label="Scan with your authenticator app"
              description={<>Or enter this key: <code className="break-all font-mono text-xs">{enrollment.secret}</code></>}
            >
              {/* The QR is an SVG data URL generated by Supabase Auth. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={enrollment.qr} alt="Two-factor QR code" className="size-36 rounded-md bg-white p-1" />
            </SettingsField>
            <SettingsField label="Code" description="The 6-digit code the app shows now.">
              {codeInput}
              <Button onClick={() => verify(enrollment.factorId)} loading={busy}>Turn on</Button>
              <Button variant="ghost" onClick={() => setEnrollment(null)} disabled={busy}>Cancel</Button>
            </SettingsField>
          </>
        )}

        {state === 'step_up' && factorId && (
          <SettingsField
            label={<span className="flex items-center gap-2">Authenticator app <Badge tone="amber">Not verified this session</Badge></span>}
            description="Enter a code to use admin actions in this session."
          >
            {codeInput}
            <Button onClick={() => verify(factorId)} loading={busy}>Verify</Button>
          </SettingsField>
        )}

        {state === 'verified' && (
          <SettingsField
            label={<span className="flex items-center gap-2">Authenticator app <Badge tone="green">On</Badge></span>}
            description="This session is verified."
          >
            <Button variant="destructive-secondary" onClick={disable} loading={busy}>Turn off</Button>
          </SettingsField>
        )}
      </Card>
    </SettingsSection>
  );
}
