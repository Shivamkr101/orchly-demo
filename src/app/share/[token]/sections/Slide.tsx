'use client'

import React from 'react'
import { cn } from '@/lib/utils'

// Slide Component Base - White card on light background (16:9 aspect ratio)
export function Slide({ 
  children, 
  className 
}: { 
  children: React.ReactNode
  className?: string 
}) {
  const [isPdfMode, setIsPdfMode] = React.useState(false)
  
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search)
      setIsPdfMode(urlParams.get('pdf') === 'true')
    }
  }, [])
  
  return (
    <div 
      className={cn(
        "min-w-full h-screen flex items-center justify-center relative",
        isPdfMode ? "p-0 bg-background" : "p-1 sm:p-2 md:p-4 lg:p-8 print:p-4 bg-subtle"
      )}
      data-slide-container="true"
    >
      <div 
        className={cn(
          "bg-background flex flex-col",
          isPdfMode 
            ? "rounded-none shadow-none w-full max-w-6xl h-162 p-16" // Fixed height 648px (16:9 of 1152px) in PDF mode
            : "rounded-lg w-full max-w-[95vw] sm:max-w-[90vw] md:max-w-6xl p-3 sm:p-4 md:p-6 lg:p-8 xl:p-12 print:p-8", // Responsive padding
          // Mobile/Tablet: use viewport height, Desktop: use aspect ratio
          isPdfMode ? "" : "h-[calc(100vh-60px)] sm:h-[calc(100vh-80px)] md:aspect-video md:h-auto",
          className
        )}
        data-slide-content="true"
      >
        {children}
      </div>
    </div>
  )
}
