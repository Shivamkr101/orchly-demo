'use client'
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline'

import React from 'react'
import { Button } from '@/components/ui/button'

/** Export-to-CSV button, the same secondary md button as Columns in a DataTable toolbar. */
export const ExportButton: React.FC<{ onClick: () => void; title?: string }> = ({ onClick, title = 'Export CSV' }) => (
  <Button variant="secondary" onClick={onClick} title={title}>
    <ArrowDownTrayIcon /> Export
  </Button>
)

/** Build + download a CSV from rows. columns: [{key, label}]. */
export function exportToCsv<R extends object>(filename: string, columns: { key: string; label: string }[], rows: R[]) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const head = columns.map((c) => esc(c.label)).join(',')
  const body = rows.map((r) => columns.map((c) => esc((r as Record<string, unknown>)[c.key])).join(',')).join('\n')
  const blob = new Blob([head + '\n' + body], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  a.click()
  URL.revokeObjectURL(url)
}
