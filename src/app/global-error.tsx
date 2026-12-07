'use client'

import { useEffect } from 'react'
import posthog from 'posthog-js'
import './globals.css'
import { Button } from '@/components/ui/button'

/*
 * The last error boundary: anything a page or the root layout throws while rendering lands here.
 * React catches it before window.onerror sees it, so exception autocapture alone would miss it.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    posthog.captureException(error, { source: 'global-error', digest: error.digest })
  }, [error])

  return (
    <html lang="en">
      <body>
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background px-6 text-center">
          <h1 className="heading-page">Something went wrong</h1>
          <p className="max-w-sm text-sm text-foreground-secondary">We have been notified. Try again, or reload the page.</p>
          <Button size="lg" className="mt-4" onClick={reset}>
            Try again
          </Button>
        </div>
      </body>
    </html>
  )
}
