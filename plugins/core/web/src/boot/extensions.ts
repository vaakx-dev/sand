import { collectScope, onRaf, onTimeout } from '@vaakx-dev/vrui'
import type { Context, Scope } from 'drydock'
import type { BundledExtension } from 'sand:extensions'
import { pluginsOffMeta } from '../contract'
import { reportStates } from './report'

const pluginsOff = () => new Set(document.querySelector<HTMLMetaElement>(`meta[name="${pluginsOffMeta}"]`)?.content.split(' ') ?? [])

const afterPaint = (ctx: Context, run: () => void) => {
  let cancel = collectScope(() =>
    typeof requestAnimationFrame === 'function'
      ? onRaf(() => {
          cancel = collectScope(() => onTimeout(run, 0)).value
        })
      : onTimeout(run, 0),
  ).value
  ctx.effect(() => () => cancel())
}

const mountDeferred = async (ctx: Context, deferred: BundledExtension[], mounted: Map<string, Scope>) => {
  const loaded = await Promise.all(
    deferred.map(async extension => {
      try {
        const mod = await extension.load!()
        return { extension, plugin: mod.default }
      } catch (error) {
        console.error(`[${extension.id}]`, error)
        return undefined
      }
    }),
  )
  for (const item of loaded) {
    if (!item?.plugin) continue
    item.extension.plugin = item.plugin
    mounted.set(item.extension.id, ctx.plugin(item.plugin))
  }
}

export const mountExtensions = (ctx: Context, bundled: BundledExtension[]) => {
  const off = pluginsOff()
  const mounted = new Map<string, Scope>()
  const builtinsFirst = [...bundled.filter(extension => extension.builtin), ...bundled.filter(extension => !extension.builtin)]
  const deferred: BundledExtension[] = []
  for (const extension of builtinsFirst) {
    if (off.has(extension.id)) continue
    if (extension.plugin) mounted.set(extension.id, ctx.plugin(extension.plugin))
    else if (extension.load) deferred.push(extension)
  }
  reportStates(ctx, bundled, mounted)
  if (deferred.length) afterPaint(ctx, () => void mountDeferred(ctx, deferred, mounted))
}
