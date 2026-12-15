import { createContext, useContext, type ReactNode } from 'react'
import { sandDarkTheme, sandLightTheme, type SandThemeMode } from '../theme'

const SandThemeContext = createContext<SandThemeMode>('dark')

export interface SandThemeProviderProps {
  mode?: SandThemeMode
  children: ReactNode
}

export function SandThemeProvider({ mode = 'dark', children }: SandThemeProviderProps) {
  const theme = mode === 'light' ? sandLightTheme : sandDarkTheme

  return (
    <SandThemeContext.Provider value={mode}>
      <div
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
    </SandThemeContext.Provider>
  )
}

export function useSandTheme() {
  const mode = useContext(SandThemeContext)
  return {
    mode,
    tokens: mode === 'light' ? sandLightTheme : sandDarkTheme,
  }
}
