'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { getJson } from '@/lib/http'

interface SetupGaps {
  missing: { id: string; label: string }[]
}

/**
 * Tells the owner of a self-hosted install which main features still need keys, from every page,
 * until they are set. Nobody else sees it, and Orchly Cloud has no owner.
 */
export function InstallSetupNotice({ slug }: { slug: string | undefined }) {
  const { data } = useQuery({
    queryKey: ['instance-setup'],
    queryFn: ({ signal }) => getJson<SetupGaps>('/api/instance/setup', { signal }),
    staleTime: 10 * 60_000,
  })
  if (!data?.missing.length) return null
  return (
    <Link
      href={`${slug ? `/${slug}` : ''}/settings/install`}
      className="tone-amber mx-1 mb-1 flex gap-2 rounded-md bg-tone px-2.5 py-2 text-xs text-tone-fg inset-ring inset-ring-tone-ring hover:opacity-90"
    >
      <ExclamationTriangleIcon className="mt-px size-4 shrink-0" />
      <span>
        <span className="font-medium">Finish setting up Orchly.</span>{' '}
        {/* A label can hold "and" itself, so the sentence does not agree a verb with the count. */}
        Add a key to turn on {data.missing.map((m) => m.label).join(' and ')}.
      </span>
    </Link>
  )
}
