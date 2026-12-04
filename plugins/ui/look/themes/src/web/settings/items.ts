import type { SettingsItem } from '@sand/settings/contract'

export const themeItems: SettingsItem[] = [
  { id: 'theme-appearance', label: 'Appearance', keywords: ['dark', 'light', 'system', 'mode', 'colour scheme', 'color scheme'] },
  { id: 'theme-css', label: 'Custom CSS', keywords: ['css', 'style', 'stylesheet'] },
  { id: 'theme-reset', label: 'Reset theme', keywords: ['default', 'restore'] },
]
