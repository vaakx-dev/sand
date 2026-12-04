import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { pluginName } from '@sand/host-plugin-library/contract'
import { service } from 'drydock'

export interface PluginTree {
  hash: string
  files: Record<string, string>
}

export interface PluginManifest {
  device: string
  plugins: Record<string, PluginTree>
  local: string[]
}

export type PluginChangeKind = 'changed' | 'new' | 'removed'

export interface PluginOffer {
  peer: string
  peerName: string
  plugin: string
  kind: PluginChangeKind
  hash: string
  files: number
  both: boolean
}

export interface InstalledPlugin {
  name: string
  files: number
  local: boolean
}

export interface PluginSyncState {
  plugins: InstalledPlugin[]
  offers: PluginOffer[]
}

export interface PluginFile {
  path: string
  data: string
  executable: boolean
}

export interface PluginFiles {
  plugin: string
  hash: string
  files: PluginFile[]
}

export interface HostPluginSync {
  shared(): Promise<string[]>
}

export const hostPluginSync = service<HostPluginSync>('hostPluginSync')

const choice = schema(z => z.object({ peer: z.string().min(1), plugins: z.array(pluginName(z)).min(1) }))

export const pluginsState = request('plugins.state', { input: z => z.object({}), output: type<PluginSyncState>() })
export const pluginsApply = request('plugins.apply', { input: choice, output: type<PluginSyncState>() })
export const pluginsSkip = request('plugins.skip', { input: choice, output: type<PluginSyncState>() })
export const pluginsLocal = request('plugins.local', { input: z => z.object({ plugin: pluginName(z), local: z.boolean() }), output: type<PluginSyncState>() })
export const pluginsExchange = request('plugins.exchange', { input: z => z.object({ manifest: z.unknown() }), output: type<unknown>(), callers: 'pc' })
export const pluginsFiles = request('plugins.files', { input: z => z.object({ plugin: pluginName(z) }), output: type<unknown>(), callers: 'pc' })

export const pluginsChange = wireEvent<PluginSyncState>('plugins.change')
