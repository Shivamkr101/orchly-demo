'use client';

import { PromptComposer } from '@/components/ai-visibility/discovery/PromptComposer';
import { DiscoveryAnalysis } from '@/components/ai-visibility/discovery/DiscoveryAnalysis';
import type { Wizard } from '../actions';

/** The topics step: the prompts discovery found, to review before tracking. While discovery runs the wizard shows its progress instead (the step's `busy` in community-steps). */
export function TopicsStep({ w }: { w: Wizard }) {
  const {
    currentWorkspace, data, discovery, discoveryError, discoveryProgress, drafts, generateTopics, topicsError,
  } = w;

  if (!discovery) {
    return topicsError ? (
      <DiscoveryAnalysis
        title={`Finding prompts for ${data.companyName || 'your site'}`}
        events={discoveryProgress.events}
        error={discoveryError || 'Something went wrong reading your site. Try again.'}
        onRetry={() => generateTopics()}
      />
    ) : null;
  }
  return (
    <PromptComposer
      variant="compact"
      drafts={drafts}
      workspaceId={currentWorkspace?.id}
      markets={discovery.markets?.length ? discovery.markets : [{ country: data.primaryMarket || 'US', language: data.primaryLanguage || 'en' }]}
      allowedModels={discovery.allowedModels ?? []}
      sources={discovery.sources}
    />
  );
}
