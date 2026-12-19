import type { MachineReading } from '@sand/processes/contract'
import { type Bars, type Columns, type Range, ranges, type Series } from './contract'
import { SHARE_STEPS } from './precision'

const COUNT = 30
const widthMs: Record<Range, number> = { '5m': 10_000, '15m': 30_000, '1h': 120_000 }
const GAP = -1

interface Bucket {
  at: number
  cpu: number
  mem: number
  count: number
}

class History {
  readonly #windows: Record<Range, Bucket[]> = { '5m': [], '15m': [], '1h': [] }

  add(reading: MachineReading) {
    for (const range of ranges) {
      const at = Math.floor(reading.at / widthMs[range])
      const windows = this.#windows[range]
      let bucket = windows.at(-1)
      if (bucket?.at !== at) {
        bucket = { at, cpu: 0, mem: 0, count: 0 }
        windows.push(bucket)
        if (windows.length > COUNT) windows.shift()
      }
      bucket.cpu += reading.cpu
      bucket.mem += 1 - reading.freeBytes / reading.totalBytes
      bucket.count++
    }
  }

  series(now: number): Series {
    const columns = (range: Range): Columns => {
      const end = Math.floor(now / widthMs[range])
      const cpu = Array<number>(COUNT).fill(GAP)
      const mem = Array<number>(COUNT).fill(GAP)
      for (const bucket of this.#windows[range]) {
        const index = COUNT - 1 + bucket.at - end
        if (index < 0 || index >= COUNT) continue
        cpu[index] = Math.round((bucket.cpu / bucket.count) * SHARE_STEPS)
        mem[index] = Math.round((bucket.mem / bucket.count) * SHARE_STEPS)
      }
      return { end, cpu, mem }
    }
    return { '5m': columns('5m'), '15m': columns('15m'), '1h': columns('1h') }
  }
}

function expand({ end, cpu, mem }: Columns): Bars {
  return { end, values: cpu.map((value, index) => (value === GAP ? null : { cpu: value / SHARE_STEPS, memory: mem[index]! / SHARE_STEPS })) }
}

function tails(old: Series, next: Series) {
  const changed: Partial<Series> = {}
  for (const range of ranges) {
    const before = old[range]
    const { end, cpu, mem } = next[range]
    const shift = end - before.end
    const first = cpu.findIndex((value, i) => value !== before.cpu[i + shift] || mem[i] !== before.mem[i + shift])
    if (first >= 0) changed[range] = { end, cpu: cpu.slice(first), mem: mem.slice(first) }
  }
  return Object.keys(changed).length ? changed : undefined
}

function append(old: Series, change: Partial<Series>) {
  const result = { ...old }
  for (const range of ranges) {
    const tail = change[range]
    if (!tail) continue
    const previous = old[range]
    const shift = tail.end - previous.end
    const join = (column: number[], recent: number[]) => column.slice(shift, shift + column.length - recent.length).concat(recent)
    result[range] = { end: tail.end, cpu: join(previous.cpu, tail.cpu), mem: join(previous.mem, tail.mem) }
  }
  return result
}

export { append, expand, History, tails, widthMs }
