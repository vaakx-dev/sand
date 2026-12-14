import { sandDarkPalette, sandLightPalette, type SandThemeMode } from '@sand/ui'
import type { ITheme } from '@xterm/xterm'

export const terminalColors = (mode: SandThemeMode): ITheme => {
  const p = mode === 'light' ? sandLightPalette : sandDarkPalette
  return {
    background: p.neutral[950],
    foreground: p.neutral[100],
    cursor: p.neutral[100],
    cursorAccent: p.neutral[950],
    selectionBackground: `${p.accent[500]}44`,
    black: p.neutral[700],
    brightBlack: p.neutral[500],
    white: p.neutral[300],
    brightWhite: p.neutral[100],
    red: p.danger[400],
    brightRed: p.danger[300],
    green: p.success[400],
    brightGreen: p.success[300],
    yellow: p.warning[400],
    brightYellow: p.warning[300],
    blue: p.info[400],
    brightBlue: p.info[300],
    magenta: p.violet[400],
    brightMagenta: p.violet[300],
    cyan: p.sky[400],
    brightCyan: p.sky[300],
  }
}
