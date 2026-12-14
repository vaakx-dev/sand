import { useEffect, useRef, type CSSProperties, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SandThemeProvider } from './components/SandThemeProvider'
import type { SandThemeMode } from './tamagui.config'

export type DomBridgeCleanup = (() => void) | void

export interface DomBridgeProps {
  mount: (container: HTMLDivElement) => DomBridgeCleanup
  className?: string
  style?: CSSProperties
  'data-testid'?: string
}

export function DomBridge({ mount, className, style, 'data-testid': testId }: DomBridgeProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const dispose = mount(el)
    return () => {
      dispose?.()
      el.replaceChildren()
    }
  }, [mount])

  return <div ref={hostRef} className={className} style={style} data-testid={testId} />
}

export interface MountReactOptions {
  theme?: SandThemeMode
  withProvider?: boolean
}

export function mountReact(element: ReactElement, container: Element, options: MountReactOptions = {}): () => void {
  const { theme = 'dark', withProvider = true } = options
  const root: Root = createRoot(container)
  const content = withProvider ? <SandThemeProvider mode={theme}>{element}</SandThemeProvider> : element
  root.render(content)
  let unmounted = false
  return () => {
    if (unmounted) return
    unmounted = true
    root.unmount()
  }
}
