import type { sandDarkPalette, SandThemeMode } from '@sand/ui/theme'
import { service } from 'drydock'

export { sandDarkPalette as sandPalette, sandLightPalette } from '@sand/ui/theme'

export type ThemeRole = keyof typeof sandDarkPalette
export type ThemePalette = Record<ThemeRole, Record<keyof typeof sandDarkPalette.neutral, string>>

export interface Theme {
  palette: ThemePalette
  mode: SandThemeMode
  page: string
}

export const theme = service<Theme>('theme')

export const lightScheme = '(prefers-color-scheme: light)'

export { sand, sandLight } from './sand'
