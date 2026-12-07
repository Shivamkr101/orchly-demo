'use client'

import React, { useCallback, useEffect } from 'react'

/**
 * Slide navigation: previous and next, bounded by the slide count, from the arrow keys, the wheel
 * or trackpad (throttled), and a horizontal swipe.
 *
 * The count is the number of slides the page actually rendered. Which slides appear depends on the
 * data (the mention-gap slide only when there is a gap), so a count worked out from the included
 * sections left the last slide unreachable whenever an optional slide was shown.
 */
export function useSlideNavigation(
  slideCount: number,
  setCurrentSlide: React.Dispatch<React.SetStateAction<number>>,
) {
  const nextSlide = useCallback(() => {
    if (slideCount > 0) setCurrentSlide((prev) => Math.min(prev + 1, slideCount - 1))
  }, [slideCount, setCurrentSlide])

  const prevSlide = useCallback(() => {
    setCurrentSlide((prev) => Math.max(prev - 1, 0))
  }, [])

  // Keyboard and mousepad navigation
  useEffect(() => {
    const handleKeyPress = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') prevSlide()
      if (e.key === 'ArrowRight') nextSlide()
    }
    
    let touchStartX = 0
    let touchEndX = 0
    
    // Throttle wheel events to prevent rapid slide changes
    let wheelTimeout: NodeJS.Timeout | null = null
    let lastWheelTime = 0
    const WHEEL_THROTTLE_MS = 800 // Increased to 800ms to prevent double slide movement
    
    const handleWheel = (e: WheelEvent) => {
      // Handle horizontal scrolling (deltaX) for slide navigation
      // Also handle vertical scrolling (deltaY) as fallback
      const isHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY)
      const isVertical = Math.abs(e.deltaY) > Math.abs(e.deltaX)
      
      if (isHorizontal || isVertical) {
        e.preventDefault()
        
        const now = Date.now()
        // If less than throttle time has passed since last wheel event, ignore
        if (now - lastWheelTime < WHEEL_THROTTLE_MS) {
          return
        }
        
        lastWheelTime = now
        
        // Clear any pending timeout
        if (wheelTimeout) {
          clearTimeout(wheelTimeout)
        }
        
        // Move to next/previous slide based on scroll direction
        if (isHorizontal) {
          // Horizontal scroll: right = next, left = previous
          if (e.deltaX > 0) {
            nextSlide()
          } else {
            prevSlide()
          }
        } else {
          // Vertical scroll: down = next, up = previous
          if (e.deltaY > 0) {
            nextSlide()
          } else {
            prevSlide()
          }
        }
        
        // Reset throttle after delay
        wheelTimeout = setTimeout(() => {
          lastWheelTime = 0
        }, WHEEL_THROTTLE_MS)
      }
    }
    
    const handleTouchStart = (e: TouchEvent) => {
      touchStartX = e.changedTouches[0].screenX
    }
    
    const handleTouchEnd = (e: TouchEvent) => {
      touchEndX = e.changedTouches[0].screenX
      const diff = touchStartX - touchEndX
      if (Math.abs(diff) > 50) {
        if (diff > 0) {
          nextSlide()
        } else {
          prevSlide()
        }
      }
    }
    
    window.addEventListener('keydown', handleKeyPress)
    window.addEventListener('wheel', handleWheel, { passive: false })
    window.addEventListener('touchstart', handleTouchStart)
    window.addEventListener('touchend', handleTouchEnd)
    
    return () => {
      window.removeEventListener('keydown', handleKeyPress)
      window.removeEventListener('wheel', handleWheel)
      window.removeEventListener('touchstart', handleTouchStart)
      window.removeEventListener('touchend', handleTouchEnd)
      if (wheelTimeout) {
        clearTimeout(wheelTimeout)
      }
    }
  }, [nextSlide, prevSlide])

  return { nextSlide, prevSlide }
}
