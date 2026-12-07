import { BuildingOffice2Icon, KeyIcon, PuzzlePieceIcon, ServerStackIcon, UserIcon, UsersIcon } from '@heroicons/react/24/solid'
import type { ComponentType } from 'react'
import { createRegistry } from '@/lib/edition/registry'

/**
 * A settings section: its route segment (/settings/<id>), the nav group it sits in, and the title
 * and line its page header shows. Paid sections register from ee/settings.ts.
 */
export interface SettingsSection {
  id: string
  group: 'Account' | 'Workspace' | 'Billing' | 'Install'
  label: string
  icon: ComponentType<{ className?: string }>
  description: string
  /** The header has a button on the right; the loading state draws a placeholder for it. */
  action?: boolean
  /** Shown only to the owner of a self-hosted install. */
  installOwnerOnly?: boolean
}

export const SETTINGS_GROUPS: SettingsSection['group'][] = ['Account', 'Workspace', 'Billing', 'Install']

export const settingsSections = createRegistry<SettingsSection>()

settingsSections.register(
  { id: 'profile', group: 'Account', label: 'Profile', icon: UserIcon, description: 'Your name and the email you sign in with' },
  { id: 'workspace', group: 'Workspace', label: 'General', icon: BuildingOffice2Icon, description: 'The name, logo and link for this workspace' },
  { id: 'team', group: 'Workspace', label: 'Team', icon: UsersIcon, description: 'Who can use this workspace and what they can do', action: true },
  { id: 'integrations', group: 'Workspace', label: 'Integrations', icon: PuzzlePieceIcon, description: 'The services connected to this workspace' },
  { id: 'api-keys', group: 'Workspace', label: 'API & MCP', icon: KeyIcon, description: 'Connect your AI tools and scripts to Orchly' },
  { id: 'install', group: 'Install', label: 'Status', icon: ServerStackIcon, description: 'The services this install runs on and the features its settings turn on', installOwnerOnly: true },
)
