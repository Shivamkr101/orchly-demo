'use client'
import { ViewColumnsIcon } from '@heroicons/react/24/outline'
import { type Table as TanTable } from '@tanstack/react-table'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import { menuItem, menuLabel } from '@/components/ui/menu-styles'

/** Custom column show/hide dropdown. */
export function ColumnsButton<T>({ table }: { table: TanTable<T> }) {
  const cols = table.getAllLeafColumns().filter((c) => c.getCanHide())
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary"><ViewColumnsIcon />Columns</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-1">
        <div className={menuLabel}>Show columns</div>
        <div className="max-h-72 overflow-auto">
          {cols.map((c) => {
            const label = c.columnDef.meta?.label ?? (typeof c.columnDef.header === 'string' ? c.columnDef.header : c.id)
            return (
              <label key={c.id} className={cn(menuItem(), 'cursor-pointer hover:bg-accent')}>
                <Checkbox checked={c.getIsVisible()} onCheckedChange={(v) => c.toggleVisibility(!!v)} />
                {label}
              </label>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}

