'use client'

import { createContext, useContext } from 'react'
import { BrandPicker, type PickerBrand } from './BrandPicker'

/**
 * Shares the comparison + simulation state across every AI-visibility tab without prop-drilling.
 * The provider lives in the section (AIVisibilitySection), which keeps the state in the section store
 * so it survives tab switches; any tab can drop in <BrandPickerConnected/> to render the brand
 * picker. Data is only fetched by the active (mounted) tab, so switching the simulated brand never
 * fans out fetches across tabs.
 */
export interface BrandFilterValue {
  brands: PickerBrand[]
  activeBrand: { name: string; domain?: string | null } | null
  ownBrandName: string
  compareBrands: Set<string>
  toggleCompare: (name: string) => void
  simulate: (b: PickerBrand | null) => void
  isSimulating: boolean
}

const BrandFilterContext = createContext<BrandFilterValue | null>(null)
export const BrandFilterProvider = BrandFilterContext.Provider
export function useBrandFilter() { return useContext(BrandFilterContext) }

/** Drop-in brand picker: reads the shared state from context. Renders nothing until brands load. */
export function BrandPickerConnected() {
  const v = useBrandFilter()
  if (!v || !v.brands.length || !v.activeBrand) return null
  return (
    <BrandPicker
      brands={v.brands}
      activeBrand={v.activeBrand}
      ownBrandName={v.ownBrandName}
      compareSelected={v.compareBrands}
      onToggleCompare={v.toggleCompare}
      onSimulate={v.simulate}
      isSimulating={v.isSimulating}
    />
  )
}
