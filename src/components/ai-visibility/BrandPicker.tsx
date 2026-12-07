'use client'
import { ChevronDownIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'

import { useState, useMemo } from 'react'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState } from '@/components/ui/empty-state'
import { fieldShell } from '@/components/ui/field-shell'
import { Input } from '@/components/ui/input'
import { getBrandFavicon } from '@/lib/favicon'
import { cn } from '@/lib/utils'

export interface PickerBrand { brand_name: string; brand_domain?: string | null; isPrimary?: boolean }

/**
 * Brand picker:
 *  - Checkboxes select brands for COMPARISON (drives leaderboards / multi-brand widgets).
 *  - Hovering a competitor reveals "Simulate": view every tab as that brand instead of your own.
 * The own brand is always present; comparison/simulation state lives in the parent (one source of truth).
 */
export function BrandPicker({ brands, activeBrand, ownBrandName, compareSelected, onToggleCompare, onSimulate, isSimulating }: {
  brands: PickerBrand[]
  activeBrand: { name: string; domain?: string | null } | null // the brand whose data is shown (own or simulated)
  ownBrandName: string
  compareSelected: Set<string> // brand_name set for comparison
  onToggleCompare: (name: string) => void
  onSimulate: (brand: PickerBrand | null) => void // null = back to own brand
  isSimulating: boolean
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => brands.filter((b) => (b.brand_name || '').toLowerCase().includes(search.toLowerCase())), [brands, search])
  const activeName = activeBrand?.name || ownBrandName

  if (!brands.length) return null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(fieldShell({ trigger: true, active: isSimulating }), 'w-auto')}>
          <span className="flex min-w-0 items-center gap-2">
            {activeBrand?.domain &&   <img src={getBrandFavicon(activeName, activeBrand.domain)} alt="" className="size-4 shrink-0 rounded-sm" />}
            <span className="max-w-37.5 truncate">{activeName}</span>
            {compareSelected.size > 1 && <Badge size="sm">+{compareSelected.size - 1}</Badge>}
          </span>
          <ChevronDownIcon className="opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="border-b border-border p-2">
          <Input icon={MagnifyingGlassIcon} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search competitors..." />
        </div>
        <div className="max-h-80 overflow-auto p-1">
          {filtered.map((b) => {
            const checked = compareSelected.has(b.brand_name)
            const isActive = activeName === b.brand_name
            const lockUncheck = checked && compareSelected.size === 1 // never uncheck the last compare brand
            return (
              <div key={b.brand_name} className="group flex h-8 items-center gap-2.5 rounded-lg px-2 hover:bg-accent">
                <Checkbox checked={checked} disabled={lockUncheck} onCheckedChange={() => { if (!lockUncheck) onToggleCompare(b.brand_name) }} onClick={(e) => e.stopPropagation()} />
                {b.brand_domain
                  ?   <img src={getBrandFavicon(b.brand_name, b.brand_domain)} alt="" className="size-4.5 shrink-0 rounded-sm" />
                  : <div className="size-4.5 shrink-0 rounded-sm bg-selected" />}
                <span className="flex-1 truncate text-sm text-foreground">{b.brand_name}{b.isPrimary && <span className="ml-1 text-xs text-muted-foreground">You</span>}</span>
                {!b.isPrimary && (
                  <Button
                    size="xs"
                    variant={isActive ? 'secondary' : 'ghost'}
                    onClick={() => { onSimulate(isActive ? null : b); setOpen(false) }}
                    className={cn(!isActive && 'opacity-0 group-hover:opacity-100')}
                  >
                    {isActive ? 'Simulating' : 'Simulate'}
                  </Button>
                )}
                {b.isPrimary && isActive && <span className="shrink-0 text-xs text-muted-foreground">Active</span>}
              </div>
            )
          })}
          {filtered.length === 0 && (
            <EmptyState variant="section" height="fit" art="search" title="No matches" />
          )}
        </div>
        <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground">Check to compare · hover a brand to simulate its view</div>
      </PopoverContent>
    </Popover>
  )
}
