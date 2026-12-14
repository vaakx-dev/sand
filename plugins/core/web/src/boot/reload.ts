import { pageBuild, wire, wireHello } from '@sand/devices-contract'
import { helloReloadEpoch } from '@sand/host-hub/contract'
import type { Context } from 'drydock'
import { helloWebBuild, SHELL_CACHE, webBuild } from '../contract'

const latest = async () => {
  const response = await fetch('/build', { cache: 'no-store' })
  return response.ok ? response.text() : undefined
}

const evictShell = async () => {
  if (typeof caches === 'undefined') return
  const cache = await caches.open(SHELL_CACHE).catch(() => undefined)
  await cache?.delete('/', { ignoreVary: true }).catch(() => undefined)
}

const reloadOnNewBuild = (ctx: Context, build: string) => {
  let bootEpoch: string | undefined
  let reloading: Promise<false> | undefined

  const triggerReload = () => {
    reloading ??= evictShell()
      .then(() => {
        location.reload()
        return false as const
      })
      .finally(() => {
        reloading = undefined
      })
    return reloading
  }

  const epochCurrent = (epoch: string | undefined): Promise<boolean> | boolean => {
    if (!epoch) return true
    if (bootEpoch === undefined) {
      bootEpoch = epoch
      return true
    }
    if (epoch === bootEpoch) return true
    return triggerReload()
  }

  const current = async (id?: string, epoch?: string) => {
    if (!(await epochCurrent(epoch))) return false
    const served = id ?? (await latest().catch(() => undefined))
    if (!served || served === build) return true
    return triggerReload()
  }

  ctx.provide(pageBuild, { current: () => current(undefined, ctx.get(wire)?.hello(helloReloadEpoch)) })
  ctx.watch(wire, found => found?.on(webBuild, id => void current(id)))
  ctx.on(wireHello, () => {
    const link = ctx.get(wire)
    void current(link?.hello(helloWebBuild), link?.hello(helloReloadEpoch))
  })
}

export { reloadOnNewBuild }
