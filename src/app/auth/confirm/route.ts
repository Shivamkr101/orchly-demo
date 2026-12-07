// GET /auth/confirm?token_hash&type&next: verifies an email link (signup, invite, recovery, email
// change) and signs the person in on the auth cookies.
// GET /auth/confirm?code&next: the same for Supabase's default email templates, which verify the
// link themselves and hand back a PKCE code. A new self-hosted project sends these until its
// templates are changed to link here with token_hash.
import type { EmailOtpType } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { safeRedirectPath } from '@/lib/security/safe-redirect'
import { createCookieClient } from '@/lib/supabase/api-auth'
import { log } from '@/lib/log'
import { errorMessage } from '@/lib/errors'

const logger = log.child({ route: 'auth/confirm' })

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url)
  const token_hash = requestUrl.searchParams.get('token_hash')
  const type = requestUrl.searchParams.get('type')
  const code = requestUrl.searchParams.get('code')
  // Same-origin paths only: `next` is attacker-controllable in a link that looks like ours.
  let next = safeRedirectPath(requestUrl.searchParams.get('next'))
  if (next.includes('/onboarding')) next = '/'

  if (code && !token_hash) {
    try {
      const supabase = await createCookieClient()
      const { error } = await supabase.auth.exchangeCodeForSession(code)
      if (!error) return NextResponse.redirect(new URL(next, request.url))
      logger.warn('email link code exchange failed', { error: error.message })
      return NextResponse.redirect(
        new URL(`/signin?error=verification_failed&message=${encodeURIComponent(error.message)}`, request.url)
      )
    } catch (err) {
      await logger.error('email link code exchange threw', err)
      return NextResponse.redirect(
        new URL(`/signin?error=verification_error&message=${encodeURIComponent(errorMessage(err))}`, request.url)
      )
    }
  }

  if (!token_hash || !type) {
    logger.warn('confirm link without token_hash or type')
    return NextResponse.redirect(new URL('/signin?error=invalid_verification_link', request.url))
  }

  try {
    const supabase = await createCookieClient()
    // An unknown type is rejected by Supabase and lands in the error branch below.
    const { error } = await supabase.auth.verifyOtp({ type: type as EmailOtpType, token_hash })
    if (!error) return NextResponse.redirect(new URL(next, request.url))
    logger.warn('email link verification failed', { type, error: error.message })
    return NextResponse.redirect(
      new URL(`/signin?error=verification_failed&message=${encodeURIComponent(error.message)}`, request.url)
    )
  } catch (err) {
    await logger.error('email link verification threw', err, { type })
    return NextResponse.redirect(
      new URL(`/signin?error=verification_error&message=${encodeURIComponent(errorMessage(err))}`, request.url)
    )
  }
}
