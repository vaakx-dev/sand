import type { Context, Scope } from 'drydock'
import type { BundledExtension, DeferredLoaders } from 'sand:extensions'
import { deferredExtensions, pluginsOffMeta } from '../contract'
import { reportStates } from './report'

const pluginsOff = () =>
  new Set(typeof document === 'undefined' ? [] : (document.querySelector<HTMLMetaElement>(`meta[name="${pluginsOffMeta}"]`)?.content.split(' ') ?? []))

const bootDeferredGroups = (search: string): 'all' | string[] | undefined => {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  const groups = new Set<string>()
  if (params.has('settings') || view === 'settings') {
    groups.add('settings')
    groups.add('chat')
  }
  if (view === 'calendar') groups.add('calendar')
  if (view === 'usage') groups.add('usage')
  if (params.has('file')) {
    groups.add('files')
    groups.add('panel')
  }
  if (params.has('panel')) {
    groups.add('panel')
    groups.add('git')
    groups.add('chat')
  }
  if (view && view !== 'thread' && view !== 'settings' && view !== 'calendar' && view !== 'usage') return 'all'
  return groups.size ? [...groups] : undefined
}

export const mountExtensions = (ctx: Context, bundled: BundledExtension[], loaders: DeferredLoaders = {}, search = typeof location === 'undefined' ? '' : location.search) => {
  const off = pluginsOff()
  const mounted = new Map<string, Scope>()
  const builtinsFirst = [...bundled.filter(extension => extension.builtin), ...bundled.filter(extension => !extension.builtin)]
  const eager: BundledExtension[] = []
  const deferredByGroup = new Map<string, BundledExtension[]>()
  for (const extension of builtinsFirst) {
    if (off.has(extension.id)) continue
    if (extension.plugin) eager.push(extension)
    else if (extension.defer) {
      const list = deferredByGroup.get(extension.defer) ?? []
      list.push(extension)
      deferredByGroup.set(extension.defer, list)
    }
  }

  const loading = new Map<string, Promise<void>>()
  const loadGroup = (group: string) => {
    const members = deferredByGroup.get(group)
    const loader = loaders[group]
    if (!members?.length || !loader) return Promise.resolve()
    const existing = loading.get(group)
    if (existing) return existing
    const pending = loader()
      .then(({ plugins }) => {
        for (const extension of members) {
          const plugin = plugins[extension.id]
          if (!plugin || mounted.has(extension.id)) continue
          extension.plugin = plugin
          mounted.set(extension.id, ctx.plugin(plugin))
        }
      })
      .catch(error => {
        loading.delete(group)
        console.error(`[deferred-extensions:${group}]`, error)
      })
    loading.set(group, pending)
    return pending
  }

  const load = (group?: string | readonly string[]) => {
    if (group === undefined) return Promise.all([...deferredByGroup.keys()].map(loadGroup)).then(() => {})
    if (typeof group === 'string') return loadGroup(group)
    return Promise.all(group.map(loadGroup)).then(() => {})
  }

  ctx.provide(deferredExtensions, { load })
  for (const extension of eager) mounted.set(extension.id, ctx.plugin(extension.plugin!))
  if (typeof window !== 'undefined') reportStates(ctx, bundled, mounted)
  const boot = bootDeferredGroups(search)
  if (boot === 'all') void load()
  else if (boot) void load(boot)
}
