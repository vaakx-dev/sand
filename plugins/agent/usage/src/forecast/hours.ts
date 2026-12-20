export const hour = 3_600_000
export const day = 24 * hour
export const historyWeeks = 4

export type Pattern = (at: number) => number

export const startOfHour = (at: number) => {
  const date = new Date(at)
  date.setMinutes(0, 0, 0)
  return date.getTime()
}

export interface Pace {
  baseline: number[]
  recent: number
  error: number
  at: number
}

function capOf(active: [number, number][], end: number, halfLife: number) {
  const weights = active.map(([at]) => 2 ** ((at - end) / halfLife))
  let tail = 0.1 * weights.reduce((sum, weight) => sum + weight, 0)
  for (const [index, [, value]] of active.entries()) {
    tail -= weights[index]!
    if (index > 0 && tail <= 0) return 3 * value
  }
  return 0
}

const baselineHalfLife = 7 * day
const recentHalfLife = 3 * hour

export const paceOf = (hours: Map<number, number>, now: number, rounding: number): Pace | undefined => {
  const end = startOfHour(now)
  const start = Math.min(...hours.keys())
  if (end - start < 24 * hour || hours.size < 4) return undefined
  const active = [...hours].filter(([at]) => at < end).sort((a, b) => b[1] - a[1])
  const cap = capOf(active, end, baselineHalfLife)
  const recentCap = capOf(active, end, recentHalfLife)
  const sums = Array<number>(24).fill(0)
  const weights = Array<number>(24).fill(0)
  let sum = 0
  let weight = 0
  let recent = 0
  let recentWeight = 0
  let squared = 0
  for (let at = start; at < end; at += hour) {
    const observed = hours.get(at) ?? 0
    const value = Math.min(observed, cap)
    const slot = new Date(at).getHours()
    const w = 2 ** ((at - end) / baselineHalfLife)
    sums[slot]! += value * w
    weights[slot]! += w
    sum += value * w
    squared += observed * observed * w
    weight += w
    const short = 2 ** ((at - end) / recentHalfLife)
    recent += Math.min(observed, recentCap) * short
    recentWeight += short
  }
  if (!sum) return undefined
  const mean = sum / weight
  const smooth = (slot: number) => (sums[slot]! + 4 * mean) / (weights[slot]! + 4)
  const baseline = sums.map((_, i) => (smooth((i + 23) % 24) + 2 * smooth(i) + smooth((i + 1) % 24)) / 4)
  const deviation = Math.sqrt(Math.max(0, squared / weight - mean ** 2))
  return { at: now, baseline, recent: recent / recentWeight, error: Math.hypot(deviation, mean * rounding) }
}

export const demand = (pace: Pace, at: number, direction: number) => {
  const age = Math.max(0, (at - pace.at) / hour)
  const blend = 0.5 * Math.exp(-age / 4)
  const normal = pace.baseline[new Date(at).getHours()]!
  const margin = pace.error * (Math.sqrt(age + 1) - Math.sqrt(age))
  return Math.max(0, normal * (1 - blend) + pace.recent * blend + direction * margin)
}
