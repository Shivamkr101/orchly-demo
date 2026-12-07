import { EnvelopeIcon, CheckIcon } from '@heroicons/react/24/outline'
import React, { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { toast } from '@/components/ui/toast';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/auth-store';
import { AuthShell } from './AuthShell';

export function EmailConfirmationPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuthStore();
  const [isResending, setIsResending] = useState(false);
  
  // Get email from search params or fallback
  const email = searchParams.get('email') || '';

  // If user becomes authenticated (email confirmed), redirect to home
  React.useEffect(() => {
    if (user) {
      // User confirmed their email and is now authenticated
      router.replace('/');
    }
  }, [user, router]);

  const handleResendEmail = async () => {
    if (!email) {
      toast.error("Error", { description: "No email address found. Please try signing up again." });
      return;
    }

    setIsResending(true);
    
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email
      });

      if (error) {
        toast.error("Error", { description: error.message });
      } else {
        toast("Email sent!", { description: "We've sent another confirmation email to your inbox." });
      }
    } catch (error) {
      toast.error("Error", { description: "Failed to resend email. Please try again." });
    } finally {
      setIsResending(false);
    }
  };

  return (
    <AuthShell
      icon={EnvelopeIcon}
      tone="blue"
      title="Check your email"
      description="We've sent a verification link to your email address"
    >
      {email && (
        <div className="rounded-xl bg-muted p-4 text-center">
          <p className="text-sm text-foreground-secondary">We sent a confirmation email to:</p>
          <p className="text-sm font-medium text-foreground">{email}</p>
        </div>
      )}

      <ul className="flex flex-col gap-3 text-sm text-foreground">
        {[
          'Click the verification link in the email to activate your account',
          "Check your spam/junk folder if you don't see it in your inbox",
          'The link will expire in 24 hours for security',
        ].map((line) => (
          <li key={line} className="flex items-start gap-3">
            <CheckIcon className="tone-green mt-0.5 size-4 shrink-0 text-tone-solid" />
            {line}
          </li>
        ))}
      </ul>

      <Separator />

      <div className="flex flex-col gap-4">
        <p className="text-center text-sm text-foreground-secondary">Didn&apos;t receive the email?</p>
        <Button variant="secondary" className="w-full" onClick={handleResendEmail} disabled={!email} loading={isResending}>
          {!isResending && <EnvelopeIcon />}
          {isResending ? 'Sending...' : 'Resend email'}
        </Button>
        <Button variant="ghost" className="self-center" onClick={() => router.push('/signin')}>
          Back to sign in
        </Button>
      </div>

      <p className="text-center text-xs text-muted-foreground">Need help? Contact our support team</p>
    </AuthShell>
  );
}
