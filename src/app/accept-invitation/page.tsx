'use client'
import { ExclamationCircleIcon } from '@heroicons/react/24/outline'

/**
 * Accept a team invitation. The email link carries `token` (our invitation row) and `token_hash` (a
 * Supabase OTP that signs the recipient in). verifyOtp redeems it here because /auth/v1/verify would
 * redirect in a shape this PKCE cookie client has no verifier for. Older link shapes are still handled.
 * accept_user_invitation re-checks everything: signed in, accepting for themselves, the invited address.
 */

import React, { useState, useEffect, Suspense, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { PageLoader } from '@/components/ui/loading'
import { Spinner } from '@/components/ui/spinner'
import { AuthShell } from '@/components/auth/AuthShell'
import { PasswordInput } from '@/components/auth/PasswordInput'
import type { EmailOtpType } from '@supabase/supabase-js'
import { fromJson } from '@/lib/supabase/json'
import { messageOf } from '@/lib/errors'
import { supabase } from '@/lib/supabase'
import { toast } from '@/components/ui/toast'

/** What accept_user_invitation answers. */
interface AcceptResult { success?: boolean; error?: string; wrong_account?: boolean; already_member?: boolean }

interface InvitationDetails {
  success: boolean
  invitation?: {
    id: string
    email: string
    role: string
    invited_by: string
    expires_at: string
  }
  organization?: {
    id: string
    name: string
  }
  error?: string
}

const MIN_PASSWORD_LENGTH = 8

function AcceptInvitationContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const token = searchParams.get('token')
  const tokenHash = searchParams.get('token_hash')
  const otpType = (searchParams.get('type') || 'invite') as EmailOtpType
  const code = searchParams.get('code')

  const [invitationDetails, setInvitationDetails] = useState<InvitationDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [accepting, setAccepting] = useState(false)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isNewUser, setIsNewUser] = useState(false)
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null)

  /**
   * Turn whatever the email link carried into a session. Failure is not fatal: an invitation can
   * still be accepted by someone who signs in the ordinary way, so the page falls through to the
   * "sign in to accept" state instead of showing an error.
   */
  const establishSession = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession()
    if (session) return session

    if (tokenHash) {
      const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: otpType })
      if (!error && data.session) return data.session
    }

    if (code) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code)
      if (!error && data.session) return data.session
    }

    return null
  }, [tokenHash, otpType, code])

  useEffect(() => {
    if (!token) {
      setInvitationDetails({ success: false, error: 'No invitation token provided' })
      setLoading(false)
      return
    }

    const load = async () => {
      try {
        const session = await establishSession()
        setSignedInEmail(session?.user?.email?.toLowerCase() ?? null)
        setIsNewUser(session?.user?.user_metadata?.is_new_user === true)

        const { data, error } = await supabase.rpc('get_invitation_details', {
          invitation_token_param: token,
        })
        if (error) throw error
        setInvitationDetails(fromJson<InvitationDetails>(data))
      } catch (error) {
        setInvitationDetails({
          success: false,
          error: messageOf(error) || 'Failed to fetch invitation details',
        })
      } finally {
        setLoading(false)
      }
    }

    load()
     
  }, [token, establishSession])

  /** This page with its token, for sign-in and sign-up to come back to. */
  const returnPath = () => `${window.location.pathname}?token=${encodeURIComponent(token ?? '')}`

  const handleSignOutAndRetry = async () => {
    await supabase.auth.signOut()
    window.location.reload()
  }

  const handleAcceptInvitation = async () => {
    if (!invitationDetails?.success || !token) return

    if (isNewUser) {
      if (password !== confirmPassword) {
        toast.error('Password mismatch', { description: 'Both passwords must match' })
        return
      }
      if (password.length < MIN_PASSWORD_LENGTH) {
        toast.error('Password too short', { description: `Use at least ${MIN_PASSWORD_LENGTH} characters` })
        return
      }
    }

    setAccepting(true)

    try {
      const { data: { user: currentUser } } = await supabase.auth.getUser()

      if (!currentUser) {
        toast.error('Sign in to continue', { description: 'This invitation link has expired. Sign in with the invited email address to accept it.' })
        router.push(`/signin?redirect_to=${encodeURIComponent(returnPath())}`)
        return
      }

      if (isNewUser && password) {
        const { error: passwordError } = await supabase.auth.updateUser({ password })
        if (passwordError) throw passwordError
      }

      const { data: acceptJson, error: acceptError } = await supabase.rpc('accept_user_invitation', {
        invitation_token_param: token,
        accepting_user_id: currentUser.id,
      })

      if (acceptError) throw acceptError
      const acceptData = fromJson<AcceptResult>(acceptJson)

      if (!acceptData?.success) {
        // A forwarded link opened in an account that was not invited: offer the way out.
        if (acceptData?.wrong_account) {
          setSignedInEmail(currentUser.email?.toLowerCase() ?? null)
        }
        throw new Error(acceptData?.error || 'Failed to accept invitation')
      }

      // The flag exists to make this page ask for a password once. Clear it so a later visit,
      // or a second invitation, does not ask again.
      if (isNewUser) {
        await supabase.auth.updateUser({ data: { is_new_user: false } })
      }

      toast('Welcome to the team', { description: acceptData.already_member
          ? `You were already part of ${invitationDetails.organization?.name}`
          : `You've joined ${invitationDetails.organization?.name}` })

      // A full load, not a client transition: the workspace store and membership caches are built
      // at boot and would otherwise still hold the pre-acceptance answer.
      window.location.href = '/'
    } catch (error) {
      toast.error('Could not accept invitation', { description: messageOf(error) || 'Failed to accept invitation' })
    } finally {
      setAccepting(false)
    }
  }

  if (loading) {
    return (
      <AuthShell>
        <div className="flex flex-col items-center gap-3 text-sm text-foreground-secondary">
          <Spinner />
          Loading invitation...
        </div>
      </AuthShell>
    )
  }

  if (!invitationDetails?.success) {
    return (
      <AuthShell
        icon={ExclamationCircleIcon}
        tone="red"
        title="Invalid invitation"
        description={invitationDetails?.error || 'This invitation link is invalid or has expired.'}
      >
        <Button size="lg" className="w-full" onClick={() => router.push('/signin')}>
          Go to sign in
        </Button>
      </AuthShell>
    )
  }

  const { invitation, organization } = invitationDetails
  const invitedEmail = invitation?.email?.toLowerCase() ?? null
  const wrongAccount = Boolean(signedInEmail && invitedEmail && signedInEmail !== invitedEmail)

  if (wrongAccount) {
    return (
      <AuthShell
        icon={ExclamationCircleIcon}
        tone="orange"
        title="Wrong account"
        description={
          <>
            This invitation was sent to <strong className="font-medium text-foreground">{invitation?.email}</strong>, but
            you&apos;re signed in as <strong className="font-medium text-foreground">{signedInEmail}</strong>.
          </>
        }
      >
        <Button size="lg" className="w-full" onClick={handleSignOutAndRetry}>
          Sign out and accept as {invitation?.email}
        </Button>
      </AuthShell>
    )
  }

  return (
    <AuthShell title={`Join ${organization?.name}`} description={`You've been invited as a ${invitation?.role}`}>
      <div className="flex flex-col gap-4">
        <Field label="Email">
          <Input value={invitation?.email ?? ''} readOnly />
        </Field>
        <Field label="Invited by">
          <Input value={invitation?.invited_by ?? ''} readOnly />
        </Field>
      </div>

      {!signedInEmail && (
        <Alert>
          <AlertDescription>
            Sign in as {invitation?.email} to accept, or create an account with that address if you don&apos;t have one.
          </AlertDescription>
        </Alert>
      )}

      {signedInEmail && isNewUser && (
        <div className="flex flex-col gap-4">
          <Field label="Create password" htmlFor="password">
            <PasswordInput
              id="password"
              placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label="Confirm password" htmlFor="confirmPassword">
            <PasswordInput
              id="confirmPassword"
              placeholder="Repeat your password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </Field>
        </div>
      )}

      <div className="flex flex-col gap-4">
        <Button
          size="lg"
          className="w-full"
          onClick={handleAcceptInvitation}
          disabled={Boolean(signedInEmail) && isNewUser && (!password || !confirmPassword)}
          loading={accepting}
        >
          {accepting ? (
            'Accepting...'
          ) : !signedInEmail ? (
            'Sign in to accept'
          ) : isNewUser ? (
            'Accept invitation and create account'
          ) : (
            'Accept invitation'
          )}
        </Button>
        {!signedInEmail && (
          <Button
            size="lg"
            variant="secondary"
            className="w-full"
            onClick={() => router.push(`/signup?redirect_to=${encodeURIComponent(returnPath())}`)}
          >
            Create an account
          </Button>
        )}
        <p className="text-center text-xs text-muted-foreground">
          By accepting, you&apos;ll join {organization?.name} and can collaborate on their workspaces.
        </p>
      </div>
    </AuthShell>
  )
}

export default function AcceptInvitationPage() {
  return (
    <Suspense
      fallback={<PageLoader message="Loading invitation" />}
    >
      <AcceptInvitationContent />
    </Suspense>
  )
}
