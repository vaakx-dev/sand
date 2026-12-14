import { sig, useSignal } from '@sand/reactive'
import { TamaguiProvider, Theme } from '@tamagui/core'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { sandConfig, sandDarkTheme, sandLightTheme, type SandThemeMode } from '../tamagui.config'

const detectInitialMode = (): SandThemeMode => {
  if (typeof document === 'undefined') return 'dark'
  if (document.documentElement.classList.contains('dark')) return 'dark'
  if (document.documentElement.style.colorScheme === 'light') return 'light'
  if (document.documentElement.style.colorScheme === 'dark') return 'dark'
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export const activeThemeMode = sig<SandThemeMode>(detectInitialMode())

export function setActiveThemeMode(mode: SandThemeMode): void {
  activeThemeMode.set(mode)
}

const SandThemeContext = createContext<SandThemeMode>('dark')

const STYLE_ELEMENT_ID = 'sand-tamagui-styles'

function ensureStylesInjected(): void {
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_ELEMENT_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = sandConfig.getCSS()
  document.head.appendChild(style)
}

export interface SandThemeProviderProps {
  mode?: SandThemeMode
  children: ReactNode
}

export function SandThemeProvider({ mode = 'dark', children }: SandThemeProviderProps) {
  useEffect(() => {
    ensureStylesInjected()
  }, [])

  const theme = mode === 'light' ? sandLightTheme : sandDarkTheme

  return (
    <SandThemeContext.Provider value={mode}>
      <TamaguiProvider config={sandConfig} defaultTheme={mode}>
        <Theme name={mode}>
          <div
            data-sand-theme={mode}
            style={{
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              minHeight: 0,
              width: '100%',
              height: '100%',
              colorScheme: mode,
              color: theme.color,
              fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif',
            }}
          >
            {children}
          </div>
        </Theme>
      </TamaguiProvider>
    </SandThemeContext.Provider>
  )
}

export function LiveSandThemeProvider({ children }: { children: ReactNode }) {
  const mode = useSignal(activeThemeMode)
  return <SandThemeProvider mode={mode}>{children}</SandThemeProvider>
}

export function useSandTheme() {
  const mode = useContext(SandThemeContext)
  return {
    mode,
    tokens: mode === 'light' ? sandLightTheme : sandDarkTheme,
  }
}
