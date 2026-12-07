import { platformName, platformLogo } from '@/lib/platforms'

export const POPULAR_COUNTRIES = [
  { code: 'US', name: 'United States', flag: '🇺🇸' },
  { code: 'GB', name: 'United Kingdom', flag: '🇬🇧' },
  { code: 'CA', name: 'Canada', flag: '🇨🇦' },
  { code: 'AU', name: 'Australia', flag: '🇦🇺' },
  { code: 'IN', name: 'India', flag: '🇮🇳' },
  { code: 'DE', name: 'Germany', flag: '🇩🇪' },
  { code: 'FR', name: 'France', flag: '🇫🇷' },
  { code: 'JP', name: 'Japan', flag: '🇯🇵' },
  { code: 'BR', name: 'Brazil', flag: '🇧🇷' },
  { code: 'MX', name: 'Mexico', flag: '🇲🇽' },
  { code: 'ES', name: 'Spain', flag: '🇪🇸' },
  { code: 'IT', name: 'Italy', flag: '🇮🇹' },
  { code: 'NL', name: 'Netherlands', flag: '🇳🇱' },
  { code: 'SE', name: 'Sweden', flag: '🇸🇪' },
  { code: 'SG', name: 'Singapore', flag: '🇸🇬' },
  { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪' },
]

/** Every platform a prompt can target, whether or not the plan includes it. */
export const AVAILABLE_MODELS = ['chatgpt', 'perplexity', 'gemini', 'google-ai-mode', 'google-ai-overview', 'claude']
  .map((id) => ({ id, name: platformName(id), icon: platformLogo(id) }))

/** A topic as /api/ai-visibility/topics lists it, narrowed to what Settings reads. */
export interface SettingsTopic {
  id: string
  name: string
  prompt_count?: number
}

export interface SettingsPrompt {
  id: string
  topic_id: string
  prompt_text: string
  country: string
  priority?: number
  enabled: boolean
  target_models?: string[]
  tag_ids?: string[]
  branding?: string | null
  branding_source?: 'auto' | 'user' | null
  intent?: string | null
  intent_source?: 'auto' | 'user' | null
}

export interface PromptForm {
  topic_id: string
  prompt_text: string
  priority?: number
  country: string
  target_models: string[]
}
