'use client'
import { GlobeAltIcon, FolderIcon, UsersIcon, TagIcon } from '@heroicons/react/24/outline'
import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { useSampleMode } from '@/lib/edition/sample'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PromptTagsSettings } from './PromptTagsSettings'
import { BrandSection } from './settings/BrandSection'
import { TopicsPromptsSection } from './settings/TopicsPromptsSection'
import { CompetitorsSection } from './settings/CompetitorsSection'

export function AIVisibilitySettings() {
  const currentWorkspace = useWorkspaceStore((s) => s.currentWorkspace)
  const sampleMode = useSampleMode()
  /*
   * Deep-linkable via ?section=topics&topic=<id>, so the topic rail on the Prompts page can hand
   * management off to this page rather than growing its own set of topic dialogs.
   */
  const searchParams = useSearchParams()
  const [activeTab, setActiveTab] = useState(() => {
    const section = searchParams?.get('section')
    return section === 'perception' ? 'topics' : section === 'topics' || section === 'tags' ? section : 'brand'
  })
  // Read once: TopicsPromptsSection seeds its state from these on mount.
  const initialTopicId = searchParams?.get('topic') || 'all'
  const initialPromptSet = searchParams?.get('prompts') === 'perception' || searchParams?.get('section') === 'perception'
    ? 'perception' : 'tracking'

  // The sections stay mounted and hide themselves, so each keeps its state across section switches.
  return (
    <div>
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList variant="secondary" gutter="page" className="pt-4">
          <TabsTrigger value="brand" icon={GlobeAltIcon}>Your Brand</TabsTrigger>
          <TabsTrigger value="topics" icon={FolderIcon}>Topics & Prompts</TabsTrigger>
          <TabsTrigger value="competitors" icon={UsersIcon}>Competitors</TabsTrigger>
          <TabsTrigger value="tags" icon={TagIcon}>Tags</TabsTrigger>
        </TabsList>
      </Tabs>

      {activeTab === 'tags' && <PromptTagsSettings workspaceId={currentWorkspace?.id} sampleMode={sampleMode} />}

      <BrandSection workspaceId={currentWorkspace?.id} active={activeTab === 'brand'} />

      <TopicsPromptsSection
        workspaceId={currentWorkspace?.id}
        workspaceSlug={currentWorkspace?.slug}
        sampleMode={sampleMode}
        active={activeTab === 'topics'}
        initialTopicId={initialTopicId}
        initialPromptSet={initialPromptSet}
      />

      <CompetitorsSection workspaceId={currentWorkspace?.id} sampleMode={sampleMode} active={activeTab === 'competitors'} />
    </div>
  )
}
