import { useSignal, type Sig } from '@sand/reactive'
import { SandThemeProvider, type SandThemeMode } from '@sand/ui'
import type { ReactNode } from 'react'

export interface SandAppProps {
  themeMode: Sig<SandThemeMode>
  content: Sig<ReactNode>
}

export function SandApp({ themeMode, content }: SandAppProps) {
  const mode = useSignal(themeMode)
  const node = useSignal(content)

  return <SandThemeProvider mode={mode}>{node}</SandThemeProvider>
}
