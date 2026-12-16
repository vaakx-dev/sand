import { afterAll, beforeAll, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'

type Follow = ReturnType<typeof import('../src/scroll/follow').followEnd>
type Chat = ReturnType<typeof chat>

const VIEW_PX = 600
const START_PX = 3000
const READING_PX = 60
const STREAMED_PX = 300

const { document, window } = parseHTML('<html><body></body></html>')
const resized: (() => void)[] = []
const realNow = performance.now

class Resizes {
  constructor(callback: () => void) {
    resized.push(callback)
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

let followEnd: typeof import('../src/scroll/follow').followEnd
let reportScrollIntent: typeof import('@sand/ui').reportScrollIntent

beforeAll(async () => {
  performance.now = () => 0
  Object.assign(globalThis, { document, Node: window.Node, CustomEvent: window.CustomEvent, CSS: { supports: () => true }, ResizeObserver: Resizes })
  followEnd = (await import('../src/scroll/follow')).followEnd
  reportScrollIntent = (await import('@sand/ui')).reportScrollIntent
})
afterAll(() => {
  performance.now = realNow
  for (const name of ['document', 'Node', 'CustomEvent', 'CSS', 'ResizeObserver']) Reflect.deleteProperty(globalThis, name)
})

const chat = () => {
  const scroller = document.createElement('div')
  const rowList = document.createElement('div')
  scroller.append(rowList)
  let height = START_PX
  let top = 0
  let moved = false
  Object.defineProperties(scroller, {
    clientHeight: { get: () => VIEW_PX },
    scrollHeight: { get: () => height },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        const next = Math.min(Math.max(value, 0), height - VIEW_PX)
        moved ||= next !== top
        top = next
      },
    },
  })
  const follow: Follow = followEnd(scroller, rowList)
  const resize = resized.pop()!
  follow.watch(rowList)

  const frame = () => {
    while (moved) {
      moved = false
      follow.scrolled()
    }
  }
  const layout = () => {
    frame()
    resize()
    frame()
  }
  const input = (event: Event, scrolledPx = 0) => {
    scroller.dispatchEvent(event)
    scroller.scrollTop += scrolledPx
    frame()
  }

  scroller.scrollTop = height
  layout()

  return {
    follow,
    scroller,
    rowList,
    fromEnd: () => height - VIEW_PX - top,
    wheel: (deltaPx: number, scrolledPx = deltaPx) => input(Object.assign(new window.Event('wheel'), { deltaY: deltaPx }), scrolledPx),
    drag(fingerPx: number, scrolledPx: number) {
      input(Object.assign(new window.Event('touchstart'), { touches: [{ clientY: 100 }] }))
      input(Object.assign(new window.Event('touchmove'), { touches: [{ clientY: 100 + fingerPx }] }), scrolledPx)
    },
    relayed(way: 'up' | 'down', scrolledPx: number, timing: 'before' | 'after' | 'afterResize' = 'before') {
      if (timing === 'before') reportScrollIntent(rowList, way)
      scroller.scrollTop += scrolledPx
      if (timing === 'afterResize') resize()
      frame()
      if (timing !== 'before') reportScrollIntent(rowList, way)
    },
    stream(px: number) {
      height += px
      scroller.scrollTop = top
      layout()
    },
  }
}

test('the slightest upward wheel step or touch drag at the end lets go at once, so streamed text never pulls the view back down', () => {
  const gestures = [(shown: Chat) => shown.wheel(-1, -0.5), (shown: Chat) => shown.drag(1, -1)]
  for (const gesture of gestures) {
    const shown = chat()
    shown.stream(STREAMED_PX)
    expect(shown.fromEnd()).toBe(0)
    gesture(shown)
    const raised = shown.fromEnd()
    shown.stream(STREAMED_PX)
    expect(shown.fromEnd()).toBe(raised + STREAMED_PX)
    expect(shown.follow.away.get()).toBe(true)
  }
})

test('a click in a reply does not turn a layout shift into an upward gesture', () => {
  const shown = chat()
  shown.rowList.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
  document.dispatchEvent(new window.Event('pointerup'))
  shown.scroller.scrollTop -= READING_PX
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(0)
})

test('reopening a parked chat drops the old gesture and follows subsequent layout changes', () => {
  const shown = chat()
  shown.wheel(-READING_PX)
  shown.follow.pause()
  shown.scroller.scrollTop = 0
  shown.stream(STREAMED_PX)
  shown.follow.resume()
  expect(shown.fromEnd()).toBe(0)
  shown.scroller.scrollTop -= READING_PX
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(0)
  shown.drag(1, -READING_PX)
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(READING_PX + STREAMED_PX)
})

test('scrolling down close to the end never snaps to it; only reaching the end follows the stream again', () => {
  const shown = chat()
  shown.wheel(-READING_PX)
  shown.wheel(10)
  expect(shown.fromEnd()).toBe(READING_PX - 10)
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(READING_PX - 10 + STREAMED_PX)
  shown.drag(-20, 20)
  expect(shown.fromEnd()).toBe(READING_PX - 30 + STREAMED_PX)
  shown.wheel(shown.fromEnd())
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(0)
  expect(shown.follow.away.get()).toBe(false)
})

test('a reply that shrinks under a view at the end keeps following, even right after a scroll down', () => {
  const shown = chat()
  shown.wheel(100, 0)
  shown.stream(-STREAMED_PX)
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(0)
  expect(shown.follow.away.get()).toBe(false)
})

test.each(['after', 'afterResize'] as const)('the wheel relay arriving %s preserves the upward scroll', timing => {
  const shown = chat()
  shown.relayed('up', -READING_PX, timing)
  expect(shown.fromEnd()).toBe(READING_PX)
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(READING_PX + STREAMED_PX)
})

test('scroll intent relayed from an embedded frame lets go on upward scroll and keeps following on downward scroll', () => {
  const shown = chat()
  shown.relayed('down', 0)
  shown.stream(-STREAMED_PX)
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(0)
  expect(shown.follow.away.get()).toBe(false)

  shown.relayed('up', -READING_PX)
  shown.stream(STREAMED_PX)
  expect(shown.fromEnd()).toBe(READING_PX + STREAMED_PX)
  expect(shown.follow.away.get()).toBe(true)
})
