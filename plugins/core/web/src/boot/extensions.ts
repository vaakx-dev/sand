import type { Context, Scope } from 'drydock'
import type { BundledExtension, DeferredLoader } from 'sand:extensions'
import { deferredExtensions, pluginsOffMeta } from '../contract'
import { reportStates } from './report'

const pluginsOff = () => new Set(document.querySelector<HTMLMetaElement>(`meta[name="${pluginsOffMeta}"]`)?.content.split(' ') ?? [])

const needsDeferredAtBoot = () => {
  const params = new URLSearchParams(location.search)
  const view = params.get('view')
  return Boolean((view && view !== 'thread') || params.has('panel') || params.has('settings') || params.has('file'))
}

export const mountExtensions = (ctx: Context, bundled: BundledExtension[], loadDeferred?: DeferredLoader) => {
  const off = pluginsOff()
  const mounted = new Map<string, Scope>()
  const builtinsFirst = [...bundled.filter(extension => extension.builtin), ...bundled.filter(extension => !extension.builtin)]
  const deferred: BundledExtension[] = []
  for (const extension of builtinsFirst) {
    if (off.has(extension.id)) continue
    if (extension.plugin) mounted.set(extension.id, ctx.plugin(extension.plugin))
    else if (extension.defer) deferred.push(extension)
  }

  let loading: Promise<void> | undefined
  const load = () => {
    if (!deferred.length || !loadDeferred) return Promise.resolve()
    loading ??= loadDeferred()
      .then(({ plugins }) => {
        for (const extension of deferred) {
          const plugin = plugins[extension.id]
          if (!plugin || mounted.has(extension.id)) continue
          extension.plugin = plugin
          mounted.set(extension.id, ctx.plugin(plugin))
        }
      })
      .catch(error => {
        loading = undefined
        console.error('[deferred-extensions]', error)
      })
    return loading
  }

  ctx.provide(deferredExtensions, { load })
  reportStates(ctx, bundled, mounted)
  if (needsDeferredAtBoot()) void load()
}
