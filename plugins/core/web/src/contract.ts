import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { service, type Status } from 'drydock'
import type { ReactNode } from 'react'

export type ExtensionStatus = 'off' | Status

export interface BrowserState {
  id: string
  status: ExtensionStatus
  error?: string
  missing?: string[]
  inject: string[]
}

export interface WebExtensionState {
  id: string
  dir: string
  label?: string
  summary?: string
  builtin: boolean
  bundled: boolean
  problem?: string
  browser?: BrowserState & { at: number }
  needs?: string[]
}

export interface WebExtensions {
  list(): WebExtensionState[]
}

export const webExtensions = service<WebExtensions>('webExtensions')

export interface DeferredExtensions {
  load(group?: string | readonly string[]): Promise<void>
}

export const deferredExtensions = service<DeferredExtensions>('deferredExtensions')

export interface SystemBars {
  surface(read: () => string | undefined): () => void
}

export const systemBars = service<SystemBars>('systemBars')

export interface StageRoot {
  mount(node: ReactNode): () => void
}

export const stageRoot = service<StageRoot>('stageRoot')

const browserState = schema(z => z.object({
  id: z.string(),
  status: z.enum(['off', 'pending', 'starting', 'active', 'failed', 'disposed']),
  error: z.string().optional(),
  missing: z.array(z.string()).optional(),
  inject: z.array(z.string()),
}))

export const webExtensionsReport = request('web.extensions.report', { input: z => z.object({ states: z.array(browserState(z)) }), output: type<void>() })

export const webBuild = wireEvent<string>('web.build')

export const helloWebBuild = helloField<string>('web.build')

export const pluginsOffMeta = 'sand-plugins-off'

export interface Shared {
  text: string
  files: File[]
}

export const SHARE_PATH = '/share'
export const SHARED_PARAM = 'shared'
export const SHARE_LANDING = `/?${SHARED_PARAM}`
export const SHARED_DATABASE = 'sand-shared'
export const SHARED_STORE = 'shares'
export const SHARED_KEY = 'latest'
export const SHELL_CACHE = 'sand-shell-v2'
