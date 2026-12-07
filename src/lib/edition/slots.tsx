'use client'

import type { ComponentType } from 'react'
import { createRegistry } from './registry'

/**
 * A place in the community UI that paid features fill from ee/client.ts. Renders every registered
 * component in order, or nothing when none is registered (the community edition).
 */
export interface Slot<P extends object> {
  register(component: ComponentType<P>): void
  filled(): boolean
  Render: ComponentType<P>
}

export function createSlot<P extends object = Record<string, never>>(): Slot<P> {
  const components = createRegistry<ComponentType<P>>()
  function Render(props: P) {
    const list = components.list()
    if (!list.length) return null
    return (
      <>
        {list.map((Component, i) => (
          <Component key={i} {...props} />
        ))}
      </>
    )
  }
  return {
    register: (component) => components.register(component),
    filled: () => components.list().length > 0,
    Render,
  }
}
