'use client'
import { CalendarDaysIcon, ChevronDownIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import { format, subDays, startOfMonth, endOfMonth, startOfDay, endOfDay } from 'date-fns'
import { DateRange } from 'react-day-picker'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { menuItem } from '@/components/ui/menu-styles'

interface DateRangePickerProps {
  value: string // '7d', '14d', '30d', '60d', '90d', or 'custom'
  onChange: (value: string, customRange?: DateRange) => void
  customDateRange?: DateRange
  className?: string
}

const presetRanges = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '14d', label: 'Last 14 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'thisMonth', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
]

const getPresetDateRange = (value: string): DateRange | undefined => {
  const today = new Date()
  
  switch (value) {
    case 'today':
      return { from: startOfDay(today), to: endOfDay(today) }
    case '7d':
      return { from: startOfDay(subDays(today, 7)), to: endOfDay(today) }
    case '14d':
      return { from: startOfDay(subDays(today, 14)), to: endOfDay(today) }
    case '30d':
      return { from: startOfDay(subDays(today, 30)), to: endOfDay(today) }
    case '90d':
      return { from: startOfDay(subDays(today, 90)), to: endOfDay(today) }
    case 'thisMonth':
      return { from: startOfDay(startOfMonth(today)), to: endOfDay(endOfMonth(today)) }
    case 'lastMonth': {
      const lastMonth = subDays(startOfMonth(today), 1)
      return { from: startOfDay(startOfMonth(lastMonth)), to: endOfDay(endOfMonth(lastMonth)) }
    }
    default:
      return undefined
  }
}

export function DateRangePicker({
  value,
  onChange,
  customDateRange,
  className,
}: DateRangePickerProps) {
  const [isOpen, setIsOpen] = React.useState(false)
  const [selectedPreset, setSelectedPreset] = React.useState<string>(value)
  const [tempDateRange, setTempDateRange] = React.useState<DateRange | undefined>(
    value === 'custom' ? customDateRange : getPresetDateRange(value)
  )

  // Update temp date range when value changes
  React.useEffect(() => {
    if (value !== 'custom' && value !== selectedPreset) {
      setSelectedPreset(value)
      setTempDateRange(getPresetDateRange(value))
    }
  }, [value])

  const handlePresetClick = (presetValue: string) => {
    setSelectedPreset(presetValue)
    const dateRange = getPresetDateRange(presetValue)
    setTempDateRange(dateRange)
  }

  const handleDateSelect = (selectedDate: DateRange | undefined) => {
    if (selectedDate?.from && selectedDate?.to) {
      setTempDateRange({
        from: startOfDay(selectedDate.from),
        to: endOfDay(selectedDate.to)
      })
    } else if (selectedDate?.from) {
      // Only 'from' date selected (partial selection)
      setTempDateRange({
        from: startOfDay(selectedDate.from),
        to: selectedDate.to
      })
    } else {
      setTempDateRange(selectedDate)
    }
    // Mark as custom when manually selecting dates
    setSelectedPreset('custom')
  }

  const handleApply = () => {
    if (tempDateRange?.from && tempDateRange?.to) {
      if (selectedPreset === 'custom') {
        // For custom ranges, pass the date range object
        onChange('custom', tempDateRange)
      } else {
        // For presets, also pass the date range for consistency
        // This allows components to use either the preset value or the actual dates
        onChange(selectedPreset, tempDateRange)
      }
      setIsOpen(false)
    }
  }

  const handleCancel = () => {
    // Reset to current value
    setSelectedPreset(value)
    setTempDateRange(value === 'custom' ? customDateRange : getPresetDateRange(value))
    setIsOpen(false)
  }

  const getDisplayValue = () => {
    if (value === 'custom' && customDateRange?.from) {
      if (customDateRange.to) {
        return `${format(customDateRange.from, 'MMM d, yyyy')} - ${format(customDateRange.to, 'MMM d, yyyy')}`
      }
      return format(customDateRange.from, 'MMM d, yyyy')
    }
    return presetRanges.find(r => r.value === value)?.label || 'Last 14 days'
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" className={cn('justify-start', className)}>
          <CalendarDaysIcon />
          {getDisplayValue()}
          <ChevronDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <div className="flex">
          <div className="flex w-40 flex-col border-r border-border p-1">
            {presetRanges.map((range) => (
              <button
                key={range.value}
                type="button"
                onClick={() => handlePresetClick(range.value)}
                className={cn(menuItem(), 'w-full text-left hover:bg-accent', selectedPreset === range.value && 'bg-accent')}
              >
                {range.label}
              </button>
            ))}
          </div>
          <div className="flex flex-col">
            <div className="p-4">
              <Calendar
                mode="range"
                selected={tempDateRange}
                onSelect={handleDateSelect}
                numberOfMonths={2}
                defaultMonth={tempDateRange?.from}
                disabled={(date) => date > new Date() || date < new Date('2020-01-01')}
              />
            </div>
            <div className="flex items-center justify-end gap-2.5 border-t border-border p-3">
              <Button variant="secondary" onClick={handleCancel}>
                Cancel
              </Button>
              <Button onClick={handleApply} disabled={!tempDateRange?.from || !tempDateRange?.to}>
                Apply
              </Button>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
