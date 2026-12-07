'use client'
import { LockClosedIcon } from '@heroicons/react/24/outline'

import * as React from 'react'

import { Button } from '@/components/ui/button'
import { FeatureLock, type HelpArticleKey } from '@/components/ui/empty-state'
import { capability } from '@/lib/edition/capabilities'
import { useFeatureAccess } from '@/hooks/useFeatureAccess'
import type { FeatureKey } from '@/lib/entitlements/features'

/*
 * The plan side of a locked page: the workspace's entitlement, worded for FeatureLock, with an
 * upgrade button when the plans dialog is available (Orchly Cloud). `preview` is the page's own
 * layout with sample data, shown behind the card.
 *
 * Cosmetic only: every gated API route checks the entitlement itself.
 */
export function FeatureGate({ feature, preview }: { feature: FeatureKey; preview?: React.ReactNode }) {
  const { planName, requiredPlans, feature: ent } = useFeatureAccess(feature)
  const openUpgrade = capability('openUpgrade')

  const primaryPlan = requiredPlans[0] || 'Pro'
  const planList =
    requiredPlans.length > 1
      ? `${requiredPlans.slice(0, -1).join(', ')} and ${requiredPlans[requiredPlans.length - 1]}`
      : primaryPlan

  return (
    <FeatureLock
      preview={preview}
      icon={LockClosedIcon}
      title={`${ent.label} is on the ${primaryPlan} plan`}
      description={ent.tagline}
      action={openUpgrade && (
        <Button
          size="lg"
          onClick={() => openUpgrade({
            title: `Upgrade to unlock ${ent.label}`,
            description: `${ent.label} is available on the ${planList} ${requiredPlans.length > 1 ? 'plans' : 'plan'}.`,
            feature: ent.label,
          })}
        >
          Upgrade to {primaryPlan}
        </Button>
      )}
      note={`Included on ${planList}. You are on ${planName || 'a free trial'}.`}
      docs={ent.docs as HelpArticleKey[]}
    />
  )
}
