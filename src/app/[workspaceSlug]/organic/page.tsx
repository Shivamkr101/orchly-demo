'use client'

import { useEffect } from 'react'
import { useRouter, useParams } from 'next/navigation'

export default function OrganicIndexRedirect() {
  const router = useRouter()
  const slug = useParams().workspaceSlug as string
  useEffect(() => { router.replace(`/${slug}/organic/dashboard`) }, [router, slug])
  return null
}
