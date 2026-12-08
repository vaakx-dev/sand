import { pageBuild, wire, wireHello } from '@sand/devices-contract'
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
  const current = async (id?: string) => {
    const served = id ?? (await latest().catch(() => undefined))
    if (!served || served === build) return true
    await evictShell()
    location.reload()
    return false
  }
  ctx.provide(pageBuild, { current: () => current() })
  ctx.watch(wire, found => found?.on(webBuild, id => void current(id)))
  ctx.on(wireHello, () => void current(ctx.get(wire)?.hello(helloWebBuild)))
}

export { reloadOnNewBuild }
