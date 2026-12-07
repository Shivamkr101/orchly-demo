import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { GoogleLogo } from '@/components/ui/provider-logos';
import { toast } from '@/components/ui/toast';
import { signIn, signInWithGoogle } from '@/lib/supabase';
import { useAuthStore } from '@/stores/auth-store';
import { publicEnv } from '@/lib/public-env';
import { trackEvent } from '@/lib/posthog';
import { rememberReturnPath } from '@/lib/auth/return-path';
import { AuthDivider, AuthShell, AuthTerms } from './AuthShell';
import { PasswordInput } from './PasswordInput';

interface SignInFormData {
  email: string;
  password: string;
}

/** `returnTo`: a same-origin path to open after signing in (the sign-in route sends email sign-ins there). */
export function SignInPage({ returnTo }: { returnTo?: string }) {
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { setUser } = useAuthStore();
  const router = useRouter();
  const { googleSignin } = publicEnv();

  const form = useForm<SignInFormData>({
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const handleSignIn = async (data: SignInFormData) => {
    setIsLoading(true);
    setError(null);
    try {
      const { data: authData, error } = await signIn(data.email, data.password);
      if (error) {
        setError(error.message);
        toast.error("Sign in failed", { description: error.message });
        return;
      }
      if (authData.user) {
        toast("Welcome back!", { description: "You have successfully signed in." });
        
        // Track sign in event
        trackEvent.userSignedIn({
          method: 'email',
          user_id: authData.user.id,
          email: authData.user.email
        });

        setUser(authData.user);
      }
    } catch (err) {
      const errorMessage = 'An unexpected error occurred';
      setError(errorMessage);
      toast.error('Error', { description: errorMessage });
      
      // Track sign in error
      trackEvent.errorOccurred('auth_signin_error', errorMessage, {
        method: 'email',
        email: data.email
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setIsGoogleLoading(true);
    try {
      rememberReturnPath(returnTo);
      const { error } = await signInWithGoogle();
      if (error) {
        toast.error("Google sign-in failed", { description: error.message });
      }
      // Success will be handled by the OAuth callback
    } catch (err) {
      toast.error("Error", { description: "Failed to initiate Google sign-in" });
    } finally {
      setIsGoogleLoading(false);
    }
  };

  return (
    <AuthShell title="Welcome back" description="Sign in to your account" showcase>
      {googleSignin && (
        <>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="w-full"
            onClick={handleGoogleSignIn}
            disabled={isLoading}
            loading={isGoogleLoading}
          >
            {!isGoogleLoading && <GoogleLogo />}
            Sign in with Google
          </Button>

          <AuthDivider />
        </>
      )}

      <form onSubmit={form.handleSubmit(handleSignIn)} className="flex flex-col gap-4">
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
            {...form.register('password', { required: 'Password is required' })}
          />
        </Field>
        <Button type="button" variant="link" size="xs" className="self-end" onClick={() => router.push('/reset-password')}>
          Forgot password?
        </Button>
        {error && <p className="text-center text-xs text-danger">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={isLoading}>
          Sign In
        </Button>
      </form>

      <p className="text-center text-sm text-foreground-secondary">
        Don&apos;t have an account?{' '}
        <Button variant="link" onClick={() => router.push(returnTo && returnTo !== '/' ? `/signup?redirect_to=${encodeURIComponent(returnTo)}` : '/signup')}>
          Sign up
        </Button>
      </p>

      <AuthTerms verb="signing in" />
    </AuthShell>
  );
}
