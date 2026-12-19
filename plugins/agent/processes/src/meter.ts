import { cpus } from 'node:os'
import { processes, type ProcessInfo } from '@sand/machine'

const WARM_FOR_MS = 15_000
const MIN_SPAN_MS = 250

interface Snapshot {
  at: number
  cpuByPid: Map<number, number>
}

export interface Measured {
  all: ProcessInfo[]
  cpuOf(entry: ProcessInfo): number
}

export const createMeter = ({ scan = processes, now = () => performance.now(), cores = cpus().length } = {}) => {
  let last: Snapshot | undefined
  let previous: Snapshot | undefined
  let pending: Promise<Measured> | undefined

  const sample = async (): Promise<Measured> => {
    const all = await scan()
    const at = now()
    if (!last || at - last.at >= MIN_SPAN_MS) {
      const cpuByPid = new Map<number, number>()
      for (const entry of all) cpuByPid.set(entry.pid, entry.cpuMs)
      previous = last
      last = { at, cpuByPid }
    }
    const before = previous
    const elapsed = before ? at - before.at : Infinity
    const spanMs = elapsed * cores
    return {
      all,
      cpuOf(entry) {
        if (!before || elapsed >= WARM_FOR_MS || !spanMs) return 0
        const priorMs = before.cpuByPid.get(entry.pid)
        return priorMs === undefined ? 0 : Math.min(1, Math.max(0, entry.cpuMs - priorMs) / spanMs)
      },
    }
  }

  const measure = () =>
    (pending ??= sample().finally(() => {
      pending = undefined
    }))

  return { measure, measureWarm: measure }
}

export type Meter = ReturnType<typeof createMeter>
