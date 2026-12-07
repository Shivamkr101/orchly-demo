import { LockClosedIcon, CheckIcon } from '@heroicons/react/24/outline'
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { AuthShell } from './AuthShell';
import { PasswordInput } from './PasswordInput';

export function UpdatePasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isValid, setIsValid] = useState(false);
  const [isUpdated, setIsUpdated] = useState(false);

  useEffect(() => {
    const rejectLink = (title: string, description: string) => {
      toast.error(title, { description });
      router.push('/reset-password');
    };

    const checkSession = async () => {
      const params = new URLSearchParams(window.location.search);
      const tokenHash = params.get('token_hash');
      const { data: { session } } = await supabase.auth.getSession();

      // A session already exists when the link was opened before or the token was exchanged
      // by the auth callback, so the recovery token only needs verifying when there is none.
      if (session) {
        setIsValid(true);
        return;
      }

      if (!tokenHash || params.get('type') !== 'recovery') {
        rejectLink('Invalid reset link', 'This password reset link is invalid or has expired.');
        return;
      }

      const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      if (error) {
        if (error.status === 403) {
          rejectLink('Reset link already used', 'This password reset link has already been used. Please request a new one.');
        } else {
          rejectLink('Invalid reset link', 'This password reset link is invalid or has expired. Please request a new one.');
        }
        return;
      }

      setIsValid(true);
    };

    void checkSession();
  }, [router]);

  const validatePasswords = () => {
    if (password.length < 8) {
      toast.error("Password too short", { description: "Password must be at least 8 characters long." });
      return false;
    }

    if (password !== confirmPassword) {
      toast.error("Passwords don't match", { description: "Please make sure both passwords match." });
      return false;
    }

    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!validatePasswords()) return;

    setIsLoading(true);

    try {
      const { error } = await supabase.auth.updateUser({ password });

      if (error) {
        toast.error("Couldn't update password", { description: error.message });
      } else {
        setIsUpdated(true);
        toast("Password updated", { description: "Your password has been updated." });
      }
    } catch {
      toast.error("Couldn't update password", { description: "Please try again." });
    } finally {
      setIsLoading(false);
    }
  };

  const signInLink = (
    <p className="text-center text-xs text-muted-foreground">
      Remember your password?{' '}
      <Button variant="link" size="xs" onClick={() => router.push('/signin')}>
        Sign in
      </Button>
    </p>
  );

  // Show loading state while checking session
  if (!isValid && !isUpdated) {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-sm text-foreground-secondary">
          <Spinner />
          Verifying reset link...
        </div>
      </AuthShell>
    );
  }

  // Show success state after password update
  if (isUpdated) {
    return (
      <AuthShell
        icon={CheckIcon}
        tone="green"
        title="Password updated!"
        description="Your password has been successfully updated"
      >
        <p className="text-center text-sm text-foreground-secondary">You can now sign in with your new password.</p>
        <Button size="lg" className="w-full" onClick={() => router.push('/signin')}>
          Continue to sign in
        </Button>
      </AuthShell>
    );
  }

  const strength = [password.length >= 6, password.length >= 8, /[A-Z]/.test(password), /[0-9]/.test(password)];

  return (
    <AuthShell title="Update your password" description="Choose a new password for your account">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="New password" htmlFor="password" hint="Must be at least 8 characters long">
          <PasswordInput
            id="password"
            size="lg"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter new password"
            required
            minLength={8}
          />
        </Field>
        <Field label="Confirm new password" htmlFor="confirmPassword">
          <PasswordInput
            id="confirmPassword"
            size="lg"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Confirm new password"
            required
            minLength={8}
          />
        </Field>

        {password && (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-foreground-secondary">Password strength:</p>
            <div className="flex gap-1">
              {strength.map((met, i) => (
                <div key={i} className={cn('h-1 flex-1 rounded-full', met ? 'tone-green bg-tone-solid' : 'bg-pressed')} />
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Include uppercase letters, numbers for better security</p>
          </div>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={!password || !confirmPassword} loading={isLoading}>
          {!isLoading && <LockClosedIcon />}
          {isLoading ? 'Updating password...' : 'Update password'}
        </Button>
      </form>
      {signInLink}
    </AuthShell>
  );
}
