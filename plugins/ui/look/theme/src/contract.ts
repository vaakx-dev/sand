import { theme as resolvePalette, type ColorMode, type ColorThemeInput } from '@vaakx-dev/vrui'
import { service } from 'drydock'

export { sandDarkPalette as sandPalette, sandLightPalette } from '@sand/ui/theme'

export type ThemeRole = 'accent' | 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'orange' | 'sky' | 'violet'

export type ThemePalette = ColorThemeInput & Record<ThemeRole, ColorThemeInput[string]>

export interface Theme {
  palette: ThemePalette
  mode: ColorMode
  page: string
}

export const themeColors = (palette: ThemePalette) => resolvePalette(palette).colors

export const theme = service<Theme>('theme')

export const lightScheme = '(prefers-color-scheme: light)'

export { sand, sandLight } from './sand'
