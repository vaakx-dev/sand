import { expect, test } from 'bun:test'
import { History } from '../src/sampler'

for (const [range, width] of [['5m', 10_000], ['15m', 30_000], ['1h', 120_000]] as const) {
  test(range + ' keeps bucket means and peaks across gaps without reviving expired readings', () => {
    const history = new History(range)
    history.add(0, 1, 1)
    history.add(width, 0.25, 0.75)
    const first = history.bars(width)
    history.add(2 * width - 1, 0.75, 0.25)
    history.add(30 * width, 0, 0.5)
    const rolled = history.bars(30 * width)
    expect(first.values.at(-1)).toMatchObject({ cpu: 0.25, memory: 0.75 })
    expect(rolled.end).toBe(30)
    expect(rolled.values).toEqual([
      { cpu: 0.5, memory: 0.5, cpuPeak: 0.75, memoryPeak: 0.75 },
      ...Array(28).fill(null),
      { cpu: 0, memory: 0.5, cpuPeak: 0, memoryPeak: 0.5 },
    ])
    expect(history.bars(60 * width).values).toEqual(Array(30).fill(null))
    history.add(90 * width, 0.5, 0.25)
    expect(history.bars(90 * width).values.at(-1)).toEqual({ cpu: 0.5, memory: 0.25, cpuPeak: 0.5, memoryPeak: 0.25 })
  })
}
