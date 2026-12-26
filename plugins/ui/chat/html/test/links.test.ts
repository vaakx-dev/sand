import { afterEach, beforeEach, expect, test } from 'bun:test'
import { openLink, sizeChanged } from '../src/page/protocol'
import { forwardLinks } from '../src/page/integrations/links'
import { listenToFrame } from '../src/web/integrations/frame'

type ClickListener = (event: FakeClick) => void

class FakeAnchor {
  readonly #href: string | null

  constructor(href: string | null) {
    this.#href = href
  }

  hasAttribute(name: string) {
    return name === 'href' && this.#href !== null
  }

  getAttribute(name: string) {
    return name === 'href' ? this.#href : null
  }
}

class FakeClick {
  readonly isTrusted: boolean
  readonly #path: unknown[]
  defaultPrevented = false

  constructor(path: unknown[], isTrusted = true) {
    this.#path = path
    this.isTrusted = isTrusted
  }

  composedPath() {
    return this.#path
  }

  preventDefault() {
    this.defaultPrevented = true
  }
}

class FakeDocument {
  activeElement: unknown = null
  readonly #capture = new Set<ClickListener>()
  readonly #bubble = new Set<ClickListener>()

  addEventListener(type: string, listener: ClickListener, options?: boolean | AddEventListenerOptions) {
    if (type !== 'click') return
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
    ;(capture ? this.#capture : this.#bubble).add(listener)
  }

  removeEventListener(type: string, listener: ClickListener, options?: boolean | AddEventListenerOptions) {
    if (type !== 'click') return
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
    ;(capture ? this.#capture : this.#bubble).delete(listener)
  }

  click(href: string | null, onLink?: ClickListener, isTrusted = true) {
    const anchor = new FakeAnchor(href)
    const event = new FakeClick([anchor, this], isTrusted)
    for (const listener of this.#capture) listener(event)
    onLink?.(event)
    for (const listener of this.#bubble) listener(event)
    return event
  }
}

class FakeWindow extends EventTarget {
  readonly location = { origin: 'https://sand.test' }
  readonly posted: unknown[] = []
  readonly parent = {
    postMessage: (message: unknown) => {
      this.posted.push(message)
    },
  }
}

const globals = ['document', 'window', 'HTMLAnchorElement', 'navigator'] as const
const saved = new Map<string, PropertyDescriptor | undefined>()

let doc: FakeDocument
let win: FakeWindow

beforeEach(() => {
  for (const name of globals) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  doc = new FakeDocument()
  win = new FakeWindow()
  Object.assign(globalThis, {
    document: doc,
    window: win,
    HTMLAnchorElement: FakeAnchor,
    navigator: { userActivation: { isActive: true } },
  })
})

afterEach(() => {
  for (const name of globals) {
    const descriptor = saved.get(name)
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  }
})

test('fragment links stay inside the page and never post openLink', () => {
  const stop = forwardLinks()
  const plain = doc.click('#storage')
  const handled = doc.click('#storage', event => event.preventDefault())
  stop()

  expect(plain.defaultPrevented).toBe(false)
  expect(handled.defaultPrevented).toBe(true)
  expect(win.posted).toEqual([])
})

test('relative links are blocked from navigating the iframe and never post openLink', () => {
  const stop = forwardLinks()
  const cases = ['/settings', 'page.html', './sub/page.html', '?tab=2', '', '//example.com/path']
  for (const href of cases) {
    const event = doc.click(href)
    expect(event.defaultPrevented).toBe(true)
  }
  stop()

  expect(win.posted).toEqual([])
})

test('explicit external http(s) links post openLink unless an in-page handler prevents default', () => {
  const stop = forwardLinks()
  const canceled = doc.click('https://example.com/blocked', event => event.preventDefault())
  const allowed = doc.click('https://example.com/docs')
  stop()

  expect(canceled.defaultPrevented).toBe(true)
  expect(allowed.defaultPrevented).toBe(true)
  expect(win.posted).toEqual([{ jsonrpc: '2.0', id: 1, method: openLink, params: { url: 'https://example.com/docs' } }])
})

test('listenToFrame opens external http(s) URLs and rejects same-origin sand URLs', () => {
  const contentWindow = { postMessage: () => {} }
  const frame = { contentWindow } as unknown as HTMLIFrameElement
  doc.activeElement = frame
  const opened: string[] = []
  const stop = listenToFrame(frame, {
    open: url => opened.push(url),
    image: () => {},
    key: () => {},
  })

  const send = (url: string) =>
    win.dispatchEvent(
      Object.assign(new Event('message'), {
        source: contentWindow,
        data: { jsonrpc: '2.0', id: 1, method: openLink, params: { url } },
      }),
    )

  send('https://sand.test/settings')
  send('https://sand.test/html-frame#storage')
  send('/settings')
  send('javascript:alert(1)')
  send('https://example.com/report')
  stop()

  expect(opened).toEqual(['https://example.com/report'])
})

test('frame resize messages follow the mounted window, not a previous document', () => {
  const heights: number[] = []
  const events = { open() {}, image() {}, key() {}, resize: (height: number) => heights.push(height) }
  const first = { contentWindow: {} } as HTMLIFrameElement
  const second = { contentWindow: {} } as HTMLIFrameElement
  const resize = (frame: HTMLIFrameElement, height: number) => win.dispatchEvent(Object.assign(new Event('message'), {
    source: frame.contentWindow, data: { jsonrpc: '2.0', method: sizeChanged, params: { height } },
  }))
  const detach = listenToFrame(first, events)
  const stop = listenToFrame(second, events)
  resize(first, 120)
  detach()
  resize(first, 240)
  resize(second, 360)
  stop()
  resize(second, 480)
  expect(heights).toEqual([120, 360])
})
