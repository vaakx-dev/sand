import { expect, test } from 'bun:test'
import { createMeter } from '../src/meter'

const entry = (cpuMs: number) => ({ pid: 42, parent: 1, name: 'worker', bytes: 100, cpuMs })

test('overlapping reports share one baseline and one CPU delta, even after a failed scan', async () => {
  let at = 0
  let scans = 0
  const meter = createMeter({
    now: () => at,
    cores: 2,
    async scan() {
      scans++
      if (at === 500) throw new Error('unavailable')
      return [entry(5000 + at / 2)]
    },
  })
  const [cold, other] = await Promise.all([meter.measure(), meter.measureWarm()])
  expect(cold).toBe(other)
  expect(cold.cpuOf(cold.all[0]!)).toBe(0)
  expect(scans).toBe(1)
  at = 500
  await expect(meter.measure()).rejects.toThrow('unavailable')
  at = 1000
  const [warm, shared] = await Promise.all([meter.measure(), meter.measure()])
  expect(warm).toBe(shared)
  expect(scans).toBe(3)
  expect(warm.cpuOf(warm.all[0]!)).toBe(0.25)
  expect(warm.cpuOf({ ...entry(9000), pid: 99 })).toBe(0)
  at = 1010
  const adjacent = await meter.measure()
  expect(adjacent.cpuOf(adjacent.all[0]!)).toBe(0.25)
  at = 20_000
  const stale = await meter.measure()
  expect(stale.cpuOf(stale.all[0]!)).toBe(0)
})
