import Link from 'next/link'
import { Button } from '@/components/ui/button'

/** Shown after an unsubscribe link from a snapshot email, with the outcome /api/unsubscribe sent. */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const { error } = await searchParams
  return (
    <div className="mx-auto mt-24 flex max-w-xl flex-col items-center gap-4 p-10 text-center">
      <h1 className="heading-page">Email Preferences</h1>
      {error ? (
        <>
          <p className="text-base text-foreground-secondary">We could not unsubscribe you.</p>
          <p className="text-sm text-muted-foreground">
            {error === 'invalid_token'
              ? 'This unsubscribe link is not valid. Use the link in your most recent snapshot email.'
              : 'Something went wrong. Try the link again in a few minutes.'}
          </p>
        </>
      ) : (
        <>
          <p className="text-base text-foreground-secondary">You have been successfully unsubscribed from snapshot emails.</p>
          <p className="text-sm text-muted-foreground">You will no longer receive daily or monthly snapshot emails.</p>
        </>
      )}
      <Button asChild size="lg" className="mt-4">
        <Link href="/">Return to Dashboard</Link>
      </Button>
    </div>
  )
}
