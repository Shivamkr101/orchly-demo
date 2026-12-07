'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState, type ComponentProps } from 'react'
import type { PlatformConfigDrawer as Drawer } from './PlatformConfigDrawer'

// The connect/manage drawer is the biggest file in AI Traffic and most visits never open it.
const PlatformConfigDrawer = dynamic(() => import('./PlatformConfigDrawer').then((m) => m.PlatformConfigDrawer), { ssr: false })

/**
 * PlatformConfigDrawer, loaded and mounted the first time it opens. It stays mounted after that so
 * it can animate closed and keep what the user typed if they reopen it.
 */
export function LazyPlatformConfigDrawer(props: ComponentProps<typeof Drawer>) {
  const [opened, setOpened] = useState(props.open)
  useEffect(() => { if (props.open) setOpened(true) }, [props.open])
  return opened || props.open ? <PlatformConfigDrawer {...props} /> : null
}
