declare module 'sand:extensions' {
  import type { AnyPlugin } from 'drydock'

  export interface BundledExtension {
    id: string
    builtin: boolean
    defer?: string
    label?: string
    summary?: string
    plugin?: AnyPlugin
  }

  export type DeferredLoader = () => Promise<{ plugins: Record<string, AnyPlugin> }>
  export type DeferredLoaders = Record<string, DeferredLoader>

  export const problems: string[]
  export const extensions: BundledExtension[]
  export const deferredLoaders: DeferredLoaders
}
