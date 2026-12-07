import { EnvelopeIcon } from '@heroicons/react/24/outline'
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { toast } from '@/components/ui/toast';
import { supabase } from '@/lib/supabase';
import { AuthShell } from './AuthShell';

export function ResetPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!email) {
      toast.error("Error", { description: "Please enter your email address" });
      return;
    }

    setIsLoading(true);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password/update`
      });

      if (error) {
        toast.error("Error", { description: error.message });
      } else {
        setEmailSent(true);
        toast("Reset email sent!", { description: "Check your email for password reset instructions." });
      }
    } catch (error) {
      toast.error("Error", { description: "Failed to send reset email. Please try again." });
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

  if (emailSent) {
    return (
      <AuthShell
        icon={EnvelopeIcon}
        tone="green"
        title="Check your email"
        description="We've sent password reset instructions to your email"
      >
        <div className="flex flex-col gap-4 text-center text-sm text-foreground-secondary">
          <p>
            We sent password reset instructions to:
            <br />
            <strong className="font-medium text-foreground">{email}</strong>
          </p>
          <ul className="flex flex-col gap-2">
            <li>Click the reset link in the email</li>
            <li>Check your spam folder if needed</li>
            <li>The link expires in 1 hour</li>
          </ul>
        </div>
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => {
            setEmailSent(false);
            setEmail('');
          }}
        >
          Send another email
        </Button>
        {signInLink}
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Reset your password" description="Enter your email address and we'll send you a reset link">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="Email address" htmlFor="email">
          <Input
            id="email"
            type="email"
            size="lg"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Enter your email address"
            required
          />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={isLoading}>
          {!isLoading && <EnvelopeIcon />}
          {isLoading ? 'Sending reset email...' : 'Send reset email'}
        </Button>
      </form>
      {signInLink}
    </AuthShell>
  );
}
