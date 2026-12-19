import { busyShare, cpuTimes, memory } from '@sand/machine'
import type { Context } from 'drydock'
import { type Bar, type Bars, machineRead, type MachineReading, ranges, type Range } from './contract'

const BARS = 30
const WIDTH_MS: Record<Range, number> = { '5m': 10_000, '15m': 30_000, '1h': 120_000 }

class Bucket {
  start = -1
  count = 0
  sumCpu = 0
  sumMem = 0
  maxCpu = 0
  maxMem = 0
  bar?: Bar

  add(start: number, cpu: number, memory: number) {
    if (this.start !== start) {
      this.start = start
      this.count = this.sumCpu = this.sumMem = this.maxCpu = this.maxMem = 0
    }
    this.count++
    this.sumCpu += cpu
    this.sumMem += memory
    this.maxCpu = Math.max(cpu, this.maxCpu)
    this.maxMem = Math.max(memory, this.maxMem)
    this.bar = undefined
  }

  value(start: number) {
    if (this.start !== start || !this.count) return null
    return (this.bar ??= Object.freeze({ cpu: this.sumCpu / this.count, memory: this.sumMem / this.count, cpuPeak: this.maxCpu, memoryPeak: this.maxMem }))
  }
}

export class History {
  readonly #buckets = Array.from({ length: BARS }, () => new Bucket())
  readonly #width: number
  #cached?: Bars

  constructor(range: Range) {
    this.#width = WIDTH_MS[range]
  }

  add(at: number, cpu: number, memory: number) {
    const window = Math.floor(at / this.#width)
    this.#buckets[window % BARS]!.add(window * this.#width, cpu, memory)
    this.#cached = undefined
  }

  bars(at: number): Bars {
    const end = Math.floor(at / this.#width)
    if (this.#cached?.end === end) return this.#cached
    const values: Bars['values'] = []
    for (let window = end - BARS + 1; window <= end; window++) {
      values.push(window < 0 ? null : this.#buckets[window % BARS]!.value(window * this.#width))
    }
    Object.freeze(values)
    return (this.#cached = Object.freeze({ end, values }))
  }
}

export const startSampler = (ctx: Context, everyMs: number) => {
  const history = { '5m': new History('5m'), '15m': new History('15m'), '1h': new History('1h') }
  let latest: MachineReading | undefined
  let times = cpuTimes()
  let pending: Promise<MachineReading> | undefined

  const sample = async (): Promise<MachineReading> => {
    const { totalBytes, freeBytes } = await memory()
    const now = cpuTimes()
    const cpu = busyShare(times, now)
    times = now
    return { at: Date.now(), totalBytes, freeBytes, cpu, cores: now.cores }
  }

  const read = () =>
    (pending ??= sample().finally(() => {
      pending = undefined
    }))

  const remember = (reading: MachineReading) => {
    latest = reading
    const used = 1 - reading.freeBytes / reading.totalBytes
    for (const range of ranges) history[range].add(reading.at, reading.cpu, used)
    ctx.emit(machineRead, reading)
  }

  ctx.effect(() => {
    let stopped = false
    const tick = () =>
      read()
        .then(remember)
        .catch(error => ctx.report(error))
        .finally(() => {
          if (!stopped) timer = setTimeout(tick, everyMs)
        })
    let timer = setTimeout(tick, everyMs)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  })

  return {
    latest: async () => latest ?? (await read()),
    bars: (range: Range) => history[range].bars(Date.now()),
  }
}

export type Sampler = ReturnType<typeof startSampler>
