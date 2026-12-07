'use client'

import { useEffect } from 'react'
import { useParams } from 'next/navigation'

/** /shopping shows Brands (the layout draws it); the URL is corrected in place, with no round trip. */
export default function ShoppingPage() {
  const { workspaceSlug } = useParams() as { workspaceSlug: string }
  useEffect(() => {
    window.history.replaceState(null, '', `/${workspaceSlug}/shopping/brands${window.location.search}`)
  }, [workspaceSlug])
  return null
}
