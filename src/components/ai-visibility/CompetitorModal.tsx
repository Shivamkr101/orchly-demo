'use client'
import { PlusIcon, TrashIcon } from '@heroicons/react/24/outline'

import React, { useState, useEffect } from 'react'
import { DialogBody, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { toast } from '@/components/ui/toast'
import { InfoTip } from '@/components/ui/info-tip'
import { errorMessage } from '@/lib/errors'

interface CompetitorRow {
  name: string
  domain: string
  aliases: string
  aliasDomains: string
}

interface CompetitorModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  editingCompetitor?: {
    id: string
    name: string
    domain: string
    aliases?: string[]
    alias_domains?: string[]
  } | null
  onSaved: () => void
  sampleMode?: boolean
}

const emptyRow = (): CompetitorRow => ({ name: '', domain: '', aliases: '', aliasDomains: '' })

export function CompetitorModal({ open, onOpenChange, workspaceId, editingCompetitor, onSaved, sampleMode }: CompetitorModalProps) {
  const [rows, setRows] = useState<CompetitorRow[]>([emptyRow()])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      if (editingCompetitor) {
        setRows([{
          name: editingCompetitor.name || '',
          domain: editingCompetitor.domain || '',
          aliases: (editingCompetitor.aliases || []).join(', '),
          aliasDomains: (editingCompetitor.alias_domains || []).join(', '),
        }])
      } else {
        setRows([emptyRow()])
      }
    }
  }, [open, editingCompetitor])

  const updateRow = (index: number, field: keyof CompetitorRow, value: string) => {
    setRows(prev => prev.map((r, i) => i === index ? { ...r, [field]: value } : r))
  }

  const addRow = () => {
    setRows(prev => [...prev, emptyRow()])
  }

  const removeRow = (index: number) => {
    if (rows.length <= 1) return
    setRows(prev => prev.filter((_, i) => i !== index))
  }

  const handleSave = async () => {
    if (sampleMode) {
      toast('Sample data', { description: 'Competitor management is off while sample data is shown' })
      return
    }

    const validRows = rows.filter(r => r.domain.trim())
    if (validRows.length === 0) {
      toast.error('Error', { description: 'At least one competitor domain is required' })
      return
    }

    setSaving(true)
    try {
      for (const row of validRows) {
        const aliases = row.aliases.split(',').map(s => s.trim()).filter(Boolean)
        const aliasDomains = row.aliasDomains.split(',').map(s => s.trim()).filter(Boolean)

        const url = editingCompetitor
          ? `/api/ai-visibility/competitors/${editingCompetitor.id}`
          : '/api/ai-visibility/competitors'

        const response = await fetch(url, {
          method: editingCompetitor ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspace_id: workspaceId,
            name: row.name.trim() || null,
            domain: row.domain.trim(),
            aliases,
            alias_domains: aliasDomains,
          })
        })

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({ error: 'Unknown error' }))
          throw new Error(errorData.error || 'Failed to save competitor')
        }
      }

      toast('Success', { description: editingCompetitor
          ? 'Competitor updated successfully'
          : `${validRows.length} competitor${validRows.length > 1 ? 's' : ''} added successfully` })
      onOpenChange(false)
      onSaved()
    } catch (error) {
      toast.error('Error', { description: errorMessage(error) })
    } finally {
      setSaving(false)
    }
  }

  const head = (label: React.ReactNode, help: string) => (
    <div className="flex items-center gap-1 text-xs text-foreground-secondary">
      {label}
      <InfoTip side="top">{help}</InfoTip>
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{editingCompetitor ? 'Edit competitor' : 'Add competitors'}</DialogTitle>
          <DialogDescription>
            {editingCompetitor
              ? 'Update competitor details and name/domain variations.'
              : 'Add competitors to track across AI visibility, citations, and rankings.'}
          </DialogDescription>
        </DialogHeader>

        {sampleMode && (
          <Alert tone="info">
            <AlertDescription><strong>Sample data:</strong> Competitor management is off while sample data is shown.</AlertDescription>
          </Alert>
        )}

        <DialogBody>
          {/* Column headers */}
          <div className="mb-3 grid grid-cols-[1fr_1fr_1fr_1fr_36px] gap-4 px-1">
            {head('Name', "The competitor's brand name as it commonly appears.")}
            {head('Website URL', "The competitor's primary domain (e.g., hubspot.com).")}
            {head(<>Other names <span className="text-muted-foreground">(optional)</span></>, "Comma-separated name variations AI models might use (e.g., 'Hub Spot, HubSpot CRM').")}
            {head(<>Other domains <span className="text-muted-foreground">(optional)</span></>, "Comma-separated subdomains or alternate domains (e.g., 'blog.hubspot.com, app.hubspot.com').")}
            <div />
          </div>

          {/* Rows */}
          <div className="space-y-3 max-h-100 overflow-y-auto py-1 px-1">
            {rows.map((row, index) => (
              <div key={index} className="grid grid-cols-[1fr_1fr_1fr_1fr_36px] gap-4 items-center">
                <Input
                  autoFocus={index === 0}
                  aria-label="Name"
                  placeholder="e.g., HubSpot"
                  value={row.name}
                  onChange={(e) => updateRow(index, 'name', e.target.value)}
                />
                <Input
                  placeholder="e.g., hubspot.com"
                  value={row.domain}
                  onChange={(e) => updateRow(index, 'domain', e.target.value)}
                />
                <Input
                  placeholder="e.g., Hub Spot, HubSpot CRM"
                  value={row.aliases}
                  onChange={(e) => updateRow(index, 'aliases', e.target.value)}
                />
                <Input
                  placeholder="e.g., blog.hubspot.com"
                  value={row.aliasDomains}
                  onChange={(e) => updateRow(index, 'aliasDomains', e.target.value)}
                />
                <Button variant="ghost" size="icon" aria-label="Remove row" onClick={() => removeRow(index)} disabled={rows.length <= 1}>
                  <TrashIcon />
                </Button>
              </div>
            ))}
          </div>

          {/* Add More, in add mode only */}
          {!editingCompetitor && (
            <Button
              variant="secondary"
              className="mt-3"
              onClick={addRow}
            >
              <PlusIcon />
              Add another
            </Button>
          )}
        </DialogBody>

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSave} loading={saving} disabled={sampleMode}>
            {saving ? 'Saving' : editingCompetitor ? 'Save changes' : `Add ${rows.filter(r => r.domain.trim()).length || ''} competitor${rows.filter(r => r.domain.trim()).length !== 1 ? 's' : ''}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
