import { isAlive, readServerInfo, waitHealthy } from '@sand/boot'
import type { ServerInfo } from '@sand/host-gateway/contract'
import { hostHealthRequest } from '@sand/host-health/contract'
import { join } from 'node:path'
import { ask } from './ask'
import { ownIdentity } from './link/identity'
import { pcKeys } from './link/keys'

const STATUS_TIMEOUT_MS = 5000
const RUNTIME_POLL_MS = 200

export { isAlive }

const answers = async (home: string, info: ServerInfo) => {
  try {
    await ownIdentity(info.url, await pcKeys(home))
    return true
  } catch {
    return false
  }
}

export const waitForRuntime = async (info: ServerInfo, home: string, timeout = 60_000) => {
  const log = join(home, 'server.log')
  const outcome = await waitHealthy(() => ask(home, info, hostHealthRequest, {}, STATUS_TIMEOUT_MS), {
    timeout,
    intervalMs: RUNTIME_POLL_MS,
    settleMs: 0,
    pid: info.pid,
    ready: report => report.runtime === 'ready',
    failed: report => report.runtime === 'failed',
  })
  if (outcome.ok) return
  if (outcome.report?.runtime === 'failed') throw new Error(`sand started, but its runtime failed: ${outcome.report.error}; see ${log}`)
  if (outcome.exited) throw new Error(`sand stopped before its runtime was ready; see ${log}`)
  throw new Error(`sand started, but its runtime is still not ready; see ${log}`)
}

export const running = async (home: string) => {
  const info = await readServerInfo(home)
  return info && isAlive(info.pid) && (await answers(home, info)) ? info : undefined
}

export const requireRunning = async (home: string, hint = 'start it with `sand serve` first') => {
  const info = await running(home)
  if (!info) throw new Error(`sand is not running; ${hint}`)
  return info
}
