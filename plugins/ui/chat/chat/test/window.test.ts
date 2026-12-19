import { expect, test } from 'bun:test'
import { HistoryWindow } from '../src/window'

const messages = Array.from({ length: 714 }, (_, index) => ({ key: `entry-${index}`, height: 40 + (index % 13) * 17.25 }))
const total = (items: typeof messages) => items.reduce((sum, item) => sum + item.height, 0)

test('a round trip through variable-height history preserves the exact loaded extent and bounds the mounted rows', () => {
  const history = new HistoryWindow()
  let shown = history.slice(messages)
  const extent = () => history.spacers.top + total(shown) + history.spacers.bottom
  const move = (above: number, below: number) => {
    history.measure(shown.map(item => item.key), index => shown[index]!.height)
    const bounds = history.shift({ above, below, height: 800 })
    expect(bounds).toBeDefined()
    shown = history.slice(messages, bounds)
    expect(shown.length).toBeLessThan(64)
  }
  while (shown[0] !== messages[0]) {
    move(0, total(shown))
    expect(extent()).toBe(total(messages.slice(messages.indexOf(shown[0]!))))
  }
  expect(history.spacers.bottom).toBeGreaterThan(0)
  while (!history.atEnd) {
    move(total(shown), 0)
    expect(extent()).toBe(total(messages))
  }
  expect(shown.at(-1)).toBe(messages.at(-1))
  expect(history.spacers.top).toBeGreaterThan(0)
})

test('paging and new replies leave a middle slice on its original messages', () => {
  const history = new HistoryWindow()
  const loaded = messages.slice(40, 600)
  history.slice(loaded)
  const shown = history.slice(loaded, history.around('entry-240'))
  expect(history.slice(messages)).toEqual(shown)
  expect(history.slice(messages, 'latest').at(-1)).toBe(messages.at(-1))
})

test('a page arriving between the viewport read and the next paint does not shift the requested rows', () => {
  const history = new HistoryWindow()
  const loaded = messages.slice(200)
  const previous = history.slice(loaded)
  const bounds = history.shift({ above: 0, below: 800, height: 800 })
  const next = history.slice(messages, bounds)
  expect(next.length).toBeGreaterThan(previous.length)
  expect(next.slice(-previous.length)).toEqual(previous)
})

test('a tall row leaving the window cannot evict a viewport of short messages', () => {
  const items = messages.map((item, index) => ({ ...item, height: index % 90 ? 24 : 4200 }))
  const history = new HistoryWindow()
  let shown = history.slice(items)
  const height = 844
  for (let offset = 0; offset < 12000; offset += 320) {
    for (let pass = 0; pass < 100; pass++) {
      history.measure(shown.map(item => item.key), index => shown[index]!.height)
      const below = offset - history.spacers.bottom
      const above = total(shown) - below - height
      const bounds = history.shift({ above, below, height })
      if (!bounds) break
      shown = history.slice(items, bounds)
    }
    const bottom = offset - history.spacers.bottom
    expect(bottom).toBeGreaterThanOrEqual(Math.min(offset, 2 * height))
    expect(total(shown) - bottom - height).toBeGreaterThanOrEqual(2 * height)
  }
})
