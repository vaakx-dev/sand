import { connectionLog } from '@sand/host-hub/contract'
import type { Socket } from 'node:net'
import { type FailedPlugin, listFailed } from './contract'
import { terminate } from './kill'
import { spawnRuntime, type Child } from './spawn'

const readyTimeout = 60_000

export type Launched = { child: Child } | { error: string; failed?: FailedPlugin[] }

export const createLauncher = (main: () => string, home: string, detached: boolean) => {
  const pending = new Map<Child, (result: Launched) => void>()
  const children = new Set<Child>()

  const launch = (safe: boolean) =>
    new Promise<Launched>(resolve => {
      const start = performance.now()
      const child = spawnRuntime(main(), home, safe, detached)
      children.add(child)
      const timer = setTimeout(
        () => settle({ error: `the runtime was not ready after ${readyTimeout / 1000} s; see server.log` }),
        readyTimeout,
      )
      const settle = (result: Launched) => {
        if (!pending.has(child)) return
        clearTimeout(timer)
        pending.delete(child)
        const durationMs = Math.round(performance.now() - start)
        if (durationMs >= 200) connectionLog('runtime.slow', { phase: 'boot.runtime', durationMs })
        if ('error' in result) terminate(child)
        resolve(result)
      }
      pending.set(child, settle)
      void child.proc!.exited.then(code => {
        children.delete(child)
        settle({ error: `the runtime exited with code ${code} before it was ready; see server.log` })
      })
    })

  const failedResult = (failed: FailedPlugin[]): Launched => ({
    error: failed.length ? `the runtime could not start because some plugins did not load: ${listFailed(failed)}` : 'the runtime could not start its server; see server.log',
    failed,
  })

  const failed = (child: Child, plugins: FailedPlugin[]) => {
    child.failed = plugins
    pending.get(child)?.(failedResult(plugins))
  }

  const ready = (child: Child, url: string) => {
    const settle = pending.get(child)
    if (!settle) return
    child.url = url
    settle({ child })
  }

  const find = (id: string) => [...children].find(child => child.id === id)

  const attach = (id: string, socket: Socket) => {
    const child = find(id)
    if (!child) return undefined
    child.socket = socket
    return child
  }

  const all = () => [...children]

  return { launch, ready, failed, attach, all, find }
}
