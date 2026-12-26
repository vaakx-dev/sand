import { afterAll, beforeAll, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'

const { document, window } = parseHTML('<html><body></body></html>')
let callback: ((entries: ResizeObserverEntry[]) => void) | undefined

class FakeResizeObserver {
  constructor(next: (entries: ResizeObserverEntry[]) => void) {
    callback = next
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

let rowSizes: typeof import('../src/scroll/sizes').rowSizes

beforeAll(async () => {
  Object.assign(globalThis, { document, Node: window.Node, CSS: { supports: () => false }, ResizeObserver: FakeResizeObserver })
  rowSizes = (await import('../src/scroll/sizes')).rowSizes
})

afterAll(() => {
  for (const name of ['document', 'Node', 'CSS', 'ResizeObserver']) Reflect.deleteProperty(globalThis, name)
})

const resizeEntry = (target: Element, blockSize: number) =>
  ({ target, borderBoxSize: [{ blockSize }], contentRect: { height: blockSize } }) as unknown as ResizeObserverEntry

test('rowSizes records baseline heights while pinned without calling getBoundingClientRect and shifts when later unpinned', () => {
  const scroller = document.createElement('div')
  const row = document.createElement('div')
  scroller.append(row)

  let rectReads = 0
  scroller.getBoundingClientRect = () => {
    rectReads++
    return { top: 100, bottom: 700 } as DOMRect
  }
  row.getBoundingClientRect = () => {
    rectReads++
    return { top: 0, bottom: 80 } as DOMRect
  }

  let pinned = true
  const shifts: number[] = []
  const watch = rowSizes(scroller, shift => void shifts.push(shift), () => !pinned)
  watch(row)

  callback!([resizeEntry(row, 100)])
  expect(watch.height(row)).toBe(100)
  expect(shifts).toEqual([0])
  expect(rectReads).toBe(0)

  pinned = false
  callback!([resizeEntry(row, 140)])
  expect(watch.height(row)).toBe(140)
  expect(shifts).toEqual([0, 40])
  expect(rectReads).toBeGreaterThan(0)
})

test('parking a chat preserves measured rows but a visible row can collapse to zero', () => {
  const scroller = document.createElement('div')
  const row = document.createElement('div')
  scroller.append(row)
  let height = 600
  Object.defineProperty(scroller, 'clientHeight', { get: () => height })
  const watch = rowSizes(scroller, () => {}, () => false)
  watch(row)
  callback!([resizeEntry(row, 125)])
  height = 0
  callback!([resizeEntry(row, 0)])
  expect(watch.height(row)).toBe(125)
  height = 600
  callback!([resizeEntry(row, 0)])
  expect(watch.height(row)).toBe(0)
})
