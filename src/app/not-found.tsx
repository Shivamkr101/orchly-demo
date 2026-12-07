import { ArrowRightEndOnRectangleIcon, HomeIcon } from '@heroicons/react/24/outline'
import Link from 'next/link'
import Image from 'next/image'
import { Button } from '@/components/ui/button'

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6">
      <Link href="/" className="mb-12">
        <Image src="/orchly-logo.svg" alt="Orchly" width={120} height={32} priority />
      </Link>

      <div className="mb-10 flex flex-col items-center gap-3 text-center">
        <p className="text-4xl text-muted-foreground select-none">404</p>
        <h1 className="heading-page">Page not found</h1>
        <p className="max-w-sm text-sm text-foreground-secondary">
          The page you&apos;re looking for doesn&apos;t exist or has been moved.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg">
          <Link href="/">
            <HomeIcon />
            Go Home
          </Link>
        </Button>
        <Button asChild variant="secondary" size="lg">
          <Link href="/signin">
            <ArrowRightEndOnRectangleIcon />
            Login
          </Link>
        </Button>
      </div>
    </div>
  )
}
