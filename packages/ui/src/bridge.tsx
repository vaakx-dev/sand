import { useComputed } from '@sand/reactive'
import { isValidElement, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactElement } from 'react'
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

export function isDomNode(value: unknown): value is Node {
  return typeof Node !== 'undefined' && value instanceof Node
}

export interface DomNodeProps {
  node: Node | null | undefined
  className?: string
  style?: CSSProperties
}

export type DomMounter = (container: HTMLElement, node: Node) => () => void

let customDomMounter: DomMounter | undefined

export function registerDomMounter(mounter: DomMounter): () => void {
  customDomMounter = mounter
  return () => {
    if (customDomMounter === mounter) customDomMounter = undefined
  }
}

export function DomNode({ node, className, style }: DomNodeProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host || !node) return
    if (customDomMounter) {
      return customDomMounter(host, node)
    }
    if (node.parentNode !== host) host.appendChild(node)
    return () => {
      if (node.parentNode === host) host.removeChild(node)
    }
  }, [node])

  return <div ref={hostRef} className={className} style={style ?? { display: 'contents' }} />
}

export type HybridContent =
  | ReactElement
  | string
  | number
  | boolean
  | null
  | undefined
  | Node
  | { get(): unknown }
  | (() => unknown)
  | readonly HybridContent[]

function ReactiveHybrid({ read }: { read: () => unknown }) {
  const value = useComputed(read)
  return <HybridNode value={value as HybridContent} />
}

export function HybridNode({ value, className, style }: { value: HybridContent; className?: string; style?: CSSProperties }) {
  if (value == null || typeof value === 'boolean') return null
  if (typeof value === 'string' || typeof value === 'number') return <>{value}</>
  if (isValidElement(value)) return value
  if (isDomNode(value)) return <DomNode node={value} className={className} style={style} />
  if (typeof value === 'function') return <ReactiveHybrid read={value} />
  if (typeof value === 'object' && 'get' in value && typeof value.get === 'function') {
    return <ReactiveHybrid read={() => value.get() as HybridContent} />
  }
  if (Array.isArray(value)) {
    return (
      <>
        {value.map((item, index) => (
          <HybridNode key={index} value={item} />
        ))}
      </>
    )
  }
  return null
}

export interface MountReactOptions {
  theme?: SandThemeMode
  withProvider?: boolean
}

export function mountReact(element: ReactElement, container: Element, options: MountReactOptions = {}): () => void {
  const defaultTheme: SandThemeMode =
    typeof document !== 'undefined' && document.documentElement.classList.contains('light') ? 'light' : 'dark'
  const { theme = defaultTheme, withProvider = true } = options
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
