'use client'

import { useEffect } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { trackEvent } from '@/lib/posthog'

export function usePostHogPageTracking() {
  const pathname = usePathname()
  const searchParams = useSearchParams()

  useEffect(() => {
    if (pathname) {
      // Extract meaningful page names from the pathname
      const getPageName = (path: string): string => {
        const segments = path.split('/').filter(Boolean)
        
        if (segments.length === 0) return 'home'
        
        // Handle workspace-specific pages
        if (segments.length >= 2 && !['signin', 'signup', 'settings', 'workflows', 'grids', 'brand', 'organic'].includes(segments[0])) {
          const workspaceSlug = segments[0]
          const section = segments[1]
          
          switch (section) {
            case 'workflows':
              if (segments[2]) {
                if (segments[3] === 'edit') return 'workflow_editor'
                if (segments[3] === 'history') return 'workflow_history'
                if (segments[3] === 'embed') return 'workflow_embed'
                return 'workflow_detail'
              }
              return 'workflows_list'
            case 'grids':
              if (segments[2] && segments[3]) return 'grid_sheet'
              if (segments[2]) return 'grid_detail'
              return 'grids_list'
            case 'brand':
              return 'brand_settings'
            case 'organic':
              if (segments[2] === 'overview') return 'organic_overview'
              if (segments[2] === 'actions') return 'organic_actions'
              return 'organic_dashboard'
            case 'settings':
              if (segments[2]) return `settings_${segments[2]}`
              return 'settings'
            default:
              return 'workspace_dashboard'
          }
        }
        
        // Handle top-level pages
        switch (segments[0]) {
          case 'signin': return 'sign_in'
          case 'signup': return 'sign_up'
          case 'workflows': return 'workflows_global'
          case 'grids': return 'grids_global'
          case 'settings': return 'settings_global'
          case 'brand': return 'brand_settings_global'
          case 'organic': 
            if (segments[1] === 'overview') return 'organic_overview_global'
            if (segments[1] === 'actions') return 'organic_actions_global'
            return 'organic_global'
          case 'reset-password': return 'reset_password'
          case 'confirm-email': return 'confirm_email'
          case 'oauth-callback': return 'oauth_callback'
          case 'google-oauth-callback': return 'google_oauth_callback'
          default: return segments[0]
        }
      }

      const pageName = getPageName(pathname)
      const fullUrl = searchParams ? `${pathname}?${searchParams.toString()}` : pathname

      trackEvent.pageViewed(pageName, {
        path: pathname,
        url: fullUrl,
        search_params: searchParams?.toString() || null
      })
    }
  }, [pathname, searchParams])
} 