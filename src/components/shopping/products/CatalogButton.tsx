'use client'
import { ArrowUpTrayIcon } from '@heroicons/react/24/outline'

import React, { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useShoppingCatalog } from '@/hooks/useShoppingData'
import { CatalogImport } from '../setup/CatalogImport'

/** Update the catalog: beside the date range on the Products tab, the import in a dialog. */
export function CatalogButton({ workspaceId }: { workspaceId: string }) {
  const [open, setOpen] = useState(false)
  const { data: catalog } = useShoppingCatalog(workspaceId)
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}><ArrowUpTrayIcon /> Update catalog</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{(catalog?.productCount ?? 0) > 0 ? 'Update your catalog' : 'Add your products'}</DialogTitle>
            <DialogDescription>Re-importing a source replaces it; matches to AI answers update across all history.</DialogDescription>
          </DialogHeader>
          <CatalogImport workspaceId={workspaceId} onDone={() => setOpen(false)} doneLabel="Done" />
        </DialogContent>
      </Dialog>
    </>
  )
}
