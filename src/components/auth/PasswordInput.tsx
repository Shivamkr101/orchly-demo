'use client'
import { EyeIcon, EyeSlashIcon } from '@heroicons/react/24/outline'

import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Input, type InputProps } from '@/components/ui/input'

/** A password field with a show/hide toggle at the end. */
export const PasswordInput = React.forwardRef<HTMLInputElement, Omit<InputProps, 'type' | 'trailing'>>((props, ref) => {
  const [visible, setVisible] = React.useState(false)
  return (
    <Input
      ref={ref}
      type={visible ? 'text' : 'password'}
      trailing={
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? <EyeSlashIcon /> : <EyeIcon />}
        </Button>
      }
      {...props}
    />
  )
})
PasswordInput.displayName = 'PasswordInput'
