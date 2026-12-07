'use client'

import { useState, type ComponentProps } from 'react'
import { QuestionMarkCircleIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui/button'
import { HelpDrawer } from '@/components/ui/help-drawer'

/** A "How it works" button in the page header that opens a drawer of questions and answers. */
export function HowItWorks({ title, faqs }: { title: string; faqs: ComponentProps<typeof HelpDrawer>['faqs'] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <QuestionMarkCircleIcon />
        How it works
      </Button>
      <HelpDrawer open={open} onOpenChange={setOpen} title={title} faqs={faqs} />
    </>
  )
}
