import React, { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { useForm } from 'react-hook-form';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { GoogleLogo } from '@/components/ui/provider-logos';
import { toast } from '@/components/ui/toast';
import { signUp, signInWithGoogle } from '@/lib/supabase';
import { useAuthStore } from '@/stores/auth-store';
import { publicEnv } from '@/lib/public-env';
import { trackEvent } from '@/lib/posthog';
import { emitAuthEvent } from '@/lib/auth-events';
import { rememberReturnPath } from '@/lib/auth/return-path';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useSignupPolicy } from '@/hooks/useSignupPolicy';
import { AuthDivider, AuthShell, AuthTerms } from './AuthShell';
import { PasswordInput } from './PasswordInput';

interface SignUpFormData {
  email: string;
  password: string;
  fullName: string;
}

/** `returnTo`: a same-origin path to open once the account exists (an invitation, for example). */
export function SignUpPage({ onSwitchToSignIn, returnTo = '/' }: { onSwitchToSignIn?: () => void; returnTo?: string }) {
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onboardingUser, setOnboardingUser] = useState<User | null>(null);
  const { setUser } = useAuthStore();
  const router = useRouter();
  const { googleSignin } = publicEnv();
  const inviteOnly = useSignupPolicy().data?.open === false;

  const form = useForm<SignUpFormData>({
    defaultValues: {
      email: '',
      password: '',
      fullName: '',
    },
  });

  const handleSignUp = async (data: SignUpFormData) => {
    setIsLoading(true);
    setError(null);
    try {
      const { data: authData, error } = await signUp(data.email, data.password, data.fullName, returnTo);
      if (error) {
        // The database refuses an uninvited address with a generic auth error; say what happened.
        const message = inviteOnly ? 'This address has no invitation to this install. Use the address your invitation was sent to.' : error.message;
        setError(message);
        toast.error("Signup failed", { description: message });
        return;
      }
      
      // For email confirmation flow, redirect to confirmation page
      // The user won't be logged in until they confirm their email
      if (authData.user && !authData.session) {
        // Track sign up event (pending email verification)
        trackEvent.userSignedUp({
          method: 'email',
          user_id: authData.user.id,
          email: authData.user.email,
          full_name: data.fullName,
          email_confirmation_required: true
        });

        emitAuthEvent({ type: 'signed-up', userId: authData.user.id, email: data.email, method: 'password', fullName: data.fullName });
        
        // Show success toast first
        toast("Account created successfully!", { description: "Please check your email and click the verification link to activate your account." });
        
        // Redirect to email confirmation page with email
        router.push('/confirm-email');
        return;
      }
      
      // If user is immediately logged in (email confirmation disabled)
      if (authData.user && authData.session) {
        // Track sign up event (immediate login)
        trackEvent.userSignedUp({
          method: 'email',
          user_id: authData.user.id,
          email: authData.user.email,
          full_name: data.fullName,
          email_confirmation_required: false
        });

        emitAuthEvent({ type: 'signed-up', userId: authData.user.id, email: data.email, method: 'password', fullName: data.fullName });
        
        toast("Welcome to Orchly!", { description: "Your account has been created and you're now signed in." });
        setUser(authData.user);
        setOnboardingUser(authData.user);
        localStorage.setItem('needs_onboarding', 'true');
      }
    } catch (err) {
      const errorMessage = 'An unexpected error occurred';
      setError(errorMessage);
      toast.error("Signup failed", { description: errorMessage });
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignUp = async () => {
    setIsGoogleLoading(true);
    try {
      rememberReturnPath(returnTo);
      const { error } = await signInWithGoogle();
      if (error) {
        toast.error("Google sign-up failed", { description: error.message });
      }
      // Success will be handled by the OAuth callback
    } catch (err) {
      toast.error("Error", { description: "Failed to initiate Google sign-up" });
    } finally {
      setIsGoogleLoading(false);
    }
  };

  if (onboardingUser) {
    // Redirect to home (popup will show there)
    window.location.href = '/';
    return null;
  }

  return (
    <AuthShell title="Create your account" description="Start tracking your brand in AI search" showcase>
      {inviteOnly && (
        <Alert tone="info">
          <AlertDescription>This Orchly install is invite-only. Sign up with the address your invitation was sent to.</AlertDescription>
        </Alert>
      )}
      {googleSignin && (
        <>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="w-full"
            onClick={handleGoogleSignUp}
            disabled={isLoading}
            loading={isGoogleLoading}
          >
            {!isGoogleLoading && <GoogleLogo />}
            Sign up with Google
          </Button>

          <AuthDivider />
        </>
      )}

      <form onSubmit={form.handleSubmit(handleSignUp)} className="flex flex-col gap-4">
        <Field label="Full name" htmlFor="fullName" error={form.formState.errors.fullName?.message}>
          <Input
            id="fullName"
            type="text"
            size="lg"
            placeholder="Full name"
            {...form.register('fullName', { required: 'Full name is required' })}
          />
        </Field>
        <Field label="Email address" htmlFor="email" error={form.formState.errors.email?.message}>
          <Input
            id="email"
            type="email"
            size="lg"
            placeholder="Email address"
            {...form.register('email', {
              required: 'Email is required',
              pattern: {
                value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i,
                message: 'Invalid email address',
              },
            })}
          />
        </Field>
        <Field label="Password" htmlFor="password" error={form.formState.errors.password?.message}>
          <PasswordInput
            id="password"
            size="lg"
            placeholder="Password"
            {...form.register('password', {
              required: 'Password is required',
              minLength: {
                value: 8,
                message: 'Password must be at least 8 characters',
              },
            })}
          />
        </Field>
        {error && <p className="text-center text-xs text-danger">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={isLoading}>
          Sign Up
        </Button>
      </form>

      <p className="text-center text-sm text-foreground-secondary">
        Already have an account?{' '}
        <Button variant="link" onClick={() => (onSwitchToSignIn ? onSwitchToSignIn() : router.push(returnTo !== '/' ? `/signin?redirect_to=${encodeURIComponent(returnTo)}` : '/signin'))}>
          Sign in
        </Button>
      </p>

      <AuthTerms verb="signing up" />
    </AuthShell>
  );
}
