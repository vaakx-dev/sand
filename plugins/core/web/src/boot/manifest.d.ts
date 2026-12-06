declare module 'sand:extensions' {
  import type { AnyPlugin } from 'drydock'

  export interface BundledExtension {
    id: string
    builtin: boolean
    defer?: boolean
    label?: string
    summary?: string
    plugin?: AnyPlugin
  }

  export type DeferredLoader = () => Promise<{ plugins: Record<string, AnyPlugin> }>

  export const problems: string[]
  export const extensions: BundledExtension[]
  export const loadDeferred: DeferredLoader | undefined
}
