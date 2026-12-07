import posthog from 'posthog-js'
import { publicEnv } from '@/lib/public-env'

export const initPostHog = () => {
  if (typeof window === 'undefined') return
  const { posthogKey, posthogHost } = publicEnv()
  if (posthogKey) {
    posthog.init(posthogKey, {
      api_host: posthogHost,
      person_profiles: 'identified_only',
      capture_pageview: false, // We'll manually capture pageviews
      capture_pageleave: true,
      // Real-user Core Web Vitals ($web_vitals events: LCP/CLS/INP/FCP per route). Until this,
      // the only performance telemetry was churn feedback.
      capture_performance: { web_vitals: true },
      // Uncaught errors and unhandled rejections become $exception events (Error Tracking). Errors a
      // React boundary catches are sent by app/global-error.tsx.
      capture_exceptions: true,
      loaded: (posthog) => {
        if (process.env.NODE_ENV === 'development') {
          console.log('PostHog loaded')
        }
      }
    })
  }
}

// SaaS-focused event tracking functions
export const trackEvent = {
  // Authentication events
  userSignedUp: (properties?: Record<string, unknown>) => {
    posthog.capture('user_signed_up', {
      ...properties,
      timestamp: new Date().toISOString()
    })
  },

  userSignedIn: (properties?: Record<string, unknown>) => {
    posthog.capture('user_signed_in', {
      ...properties,
      timestamp: new Date().toISOString()
    })
  },

  userSignedOut: () => {
    posthog.capture('user_signed_out', {
      timestamp: new Date().toISOString()
    })
  },

  // Feature usage events
  workflowCreated: (workflowId: string, workflowType?: string) => {
    posthog.capture('workflow_created', {
      workflow_id: workflowId,
      workflow_type: workflowType,
      timestamp: new Date().toISOString()
    })
  },

  workflowExecuted: (workflowId: string, success: boolean, duration?: number) => {
    posthog.capture('workflow_executed', {
      workflow_id: workflowId,
      success,
      duration_ms: duration,
      timestamp: new Date().toISOString()
    })
  },

  gridCreated: (gridId: string, rowCount?: number) => {
    posthog.capture('grid_created', {
      grid_id: gridId,
      initial_row_count: rowCount,
      timestamp: new Date().toISOString()
    })
  },

  gridDataExported: (gridId: string, format: string) => {
    posthog.capture('grid_data_exported', {
      grid_id: gridId,
      export_format: format,
      timestamp: new Date().toISOString()
    })
  },

  // Integration events
  integrationConnected: (provider: string) => {
    posthog.capture('integration_connected', {
      provider,
      timestamp: new Date().toISOString()
    })
  },

  integrationDisconnected: (provider: string) => {
    posthog.capture('integration_disconnected', {
      provider,
      timestamp: new Date().toISOString()
    })
  },

  // Billing events
  subscriptionUpgraded: (planName: string, previousPlan?: string) => {
    posthog.capture('subscription_upgraded', {
      plan_name: planName,
      previous_plan: previousPlan,
      timestamp: new Date().toISOString()
    })
  },

  subscriptionCancelled: (planName: string, reason?: string) => {
    posthog.capture('subscription_cancelled', {
      plan_name: planName,
      cancellation_reason: reason,
      timestamp: new Date().toISOString()
    })
  },

  // Engagement events
  pageViewed: (pageName: string, properties?: Record<string, unknown>) => {
    posthog.capture('$pageview', {
      page_name: pageName,
      ...properties,
      timestamp: new Date().toISOString()
    })
  },

  featureUsed: (featureName: string, context?: Record<string, unknown>) => {
    posthog.capture('feature_used', {
      feature_name: featureName,
      ...context,
      timestamp: new Date().toISOString()
    })
  },

  // Error tracking
  errorOccurred: (errorType: string, errorMessage: string, context?: Record<string, unknown>) => {
    posthog.capture('error_occurred', {
      error_type: errorType,
      error_message: errorMessage,
      ...context,
      timestamp: new Date().toISOString()
    })
  },

  // Custom event for any additional tracking
  custom: (eventName: string, properties?: Record<string, unknown>) => {
    posthog.capture(eventName, {
      ...properties,
      timestamp: new Date().toISOString()
    })
  }
}

// User identification and properties
export const identifyUser = (userId: string, properties?: Record<string, unknown>) => {
  posthog.identify(userId, properties)
}

export const setUserProperties = (properties: Record<string, unknown>) => {
  posthog.people.set(properties)
}

export const resetUser = () => {
  posthog.reset()
}
