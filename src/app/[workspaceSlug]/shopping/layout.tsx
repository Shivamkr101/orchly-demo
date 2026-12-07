'use client'

import { ShoppingSection } from '@/components/shopping/ShoppingSection'

/**
 * The Shopping section frame (tab bar, plan gate, filters, setup gate and the tab body), mounted once
 * for every /shopping/* URL. Tabs switch with history.pushState, so the pages under it render nothing.
 */
export default function ShoppingLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ShoppingSection />
      {children}
    </>
  )
}
