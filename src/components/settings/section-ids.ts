import '@edition/settings'
import { settingsSections } from './registry'

/** Every settings section's route segment (/settings/<id>), including paid ones when present. */
function settingsSectionIds(): string[] {
  return settingsSections.list().map((s) => s.id)
}

/** Where /settings with no section opens. */
export const DEFAULT_SETTINGS_SECTION = 'profile'

/** Old section ids that still arrive in links and bookmarks, and where they now live. */
export const RENAMED_SETTINGS_SECTIONS: Record<string, string> = { personal: 'profile' }

export function isSettingsSection(id: string | undefined): id is string {
  return !!id && settingsSectionIds().includes(id)
}
