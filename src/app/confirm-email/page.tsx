'use client'

import { Suspense } from 'react'
import { EmailConfirmationPage } from '@/components/auth/EmailConfirmationPage'
import { PageLoader } from '@/components/ui/loading'

function ConfirmEmailContent() {
  return <EmailConfirmationPage />
}

export default function ConfirmEmail() {
  // This page handles email confirmation after signup
  // EmailConfirmationPage component handles its own state
  return (
    <Suspense fallback={<PageLoader />}>
      <ConfirmEmailContent />
    </Suspense>
  )
} 