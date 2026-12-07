import type { HostHealth } from '@sand/host-health/contract'
import { errorMessage } from '@sand/util'
import { isHealthy, type HealthOutcome } from './check'

interface WaitHealthyOptions {
  timeout?: number
  intervalMs?: number
  settleMs?: number
  pid?: number
  ready?: (report: HostHealth) => boolean
  failed?: (report: HostHealth) => boolean
}

const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_INTERVAL_MS = 1000
const DEFAULT_SETTLE_MS = 10_000

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function isBad(report: HostHealth): boolean {
  return report.runtime === 'failed' || (report.runtime === 'ready' && (!report.web || report.failedPlugins.length > 0))
}

function exitedOutcome(report?: HostHealth): HealthOutcome {
  return { ok: false, report, error: 'sand stopped before it was ready', exited: true }
}

async function waitHealthy(
  read: () => Promise<HostHealth>,
  {
    timeout = DEFAULT_TIMEOUT_MS,
    intervalMs = DEFAULT_INTERVAL_MS,
    settleMs = DEFAULT_SETTLE_MS,
    pid,
    ready = isHealthy,
    failed = isBad,
  }: WaitHealthyOptions = {},
): Promise<HealthOutcome> {
  const deadline = Date.now() + timeout
  let last: HealthOutcome = { ok: false, error: 'sand did not answer' }
  let badSince: number | undefined
  while (true) {
    if (pid !== undefined && !isAlive(pid)) return exitedOutcome(last.report)
    try {
      const report = await read()
      if (ready(report)) return { ok: true, report }
      last = { ok: false, report }
      badSince = failed(report) ? (badSince ?? Date.now()) : undefined
    } catch (error) {
      last = { ok: false, report: last.report, error: errorMessage(error) }
    }
    if (pid !== undefined && !isAlive(pid)) return exitedOutcome(last.report)
    if (badSince !== undefined && Date.now() - badSince >= settleMs) return last
    if (Date.now() >= deadline) return last
    await Bun.sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())))
  }
}

export { isAlive, waitHealthy, type WaitHealthyOptions }
