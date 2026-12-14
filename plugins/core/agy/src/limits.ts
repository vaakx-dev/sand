import type { LimitWindow, PlanLimits } from '@sand/accounts/contract'
import { HOUR_MS, limitWindow, WEEK_MS } from '@sand/app-plan'
import { agy, usageArgs } from './binary'

const DURATIONS_MS: Record<string, number> = {
  Weekly: WEEK_MS,
  'Five Hour': 5 * HOUR_MS,
}

const PERIOD = new RegExp(`(${Object.keys(DURATIONS_MS).join('|')}) Limit`)

function windowOf(line: string): LimitWindow | undefined {
  const [group, name, remaining, resets] = line.split('\t')
  const period = name?.match(PERIOD)?.[1]
  const left = Number.parseFloat(remaining ?? '')
  if (!group || !period || !Number.isFinite(left)) return undefined
  return limitWindow({ used: 1 - left / 100, durationMs: DURATIONS_MS[period], resetsAt: Date.parse(resets ?? ''), scope: group.replace(/ Models$/, '') })
}

function limitsOf(printed: string): PlanLimits | undefined {
  const windows = printed.split('\n').flatMap(line => windowOf(line.trim()) ?? [])
  return windows.length ? { windows } : undefined
}

const PROBE_TIMEOUT_MS = 15_000
const RETRY_DELAY_MS = 1_000
const MAX_ATTEMPTS = 2

async function spawnUsage(binary: string, folder?: string): Promise<PlanLimits | undefined> {
  const child = Bun.spawn([binary, ...usageArgs(folder)], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', windowsHide: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>(resolve => {
    timer = setTimeout(() => {
      try {
        child.kill()
      } catch {}
      resolve('timeout')
    }, PROBE_TIMEOUT_MS)
  })
  try {
    const result = await Promise.race([Promise.all([new Response(child.stdout).text(), child.exited]), timedOut])
    if (result === 'timeout') return undefined
    const [printed, code] = result
    return code === 0 ? limitsOf(printed) : undefined
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function readLimits(folder?: string): Promise<PlanLimits | undefined> {
  const binary = await agy.require()
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const found = await spawnUsage(binary, folder)
    if (found) return found
    if (attempt < MAX_ATTEMPTS) await Bun.sleep(RETRY_DELAY_MS)
  }
  return undefined
}

export { limitsOf, readLimits }
