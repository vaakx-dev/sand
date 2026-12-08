import type { MediaView } from '@sand/media/web/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
import type { TranscriptContext } from '../src/context'

const { document, window } = parseHTML('<html><body></body></html>')

let chatImages: typeof import('../src/image').chatImages
let mount: typeof import('@vaakx-dev/vrui').mount
let span: typeof import('@vaakx-dev/vrui').span

const DOM_GLOBALS = ['document', 'window', 'Node', 'Element', 'HTMLElement', 'SVGElement', 'DocumentFragment', 'Comment', 'Text'] as const

beforeAll(async () => {
  Object.assign(globalThis, {
    document,
    window,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    DocumentFragment: window.DocumentFragment,
    Comment: window.Comment,
    Text: window.Text,
  })
  const vrui = await import('@vaakx-dev/vrui')
  mount = vrui.mount
  span = vrui.span
  chatImages = (await import('../src/image')).chatImages
})

afterAll(() => {
  for (const name of DOM_GLOBALS) {
    Reflect.deleteProperty(globalThis, name)
  }
})

function fakeContext() {
  let onMediaView: ((found: MediaView | undefined) => void) | undefined
  const ctx = {
    kit: {
      metaLine: (text: string) => span({ class: 'text-xs text-neutral-500' }, text),
    },
    watch: (_role: unknown, listener: (found: MediaView | undefined) => void) => {
      onMediaView = listener
      listener(undefined)
    },
    get: () => undefined,
  } as unknown as TranscriptContext
  return {
    ctx,
    setMediaView: (view: MediaView | undefined) => onMediaView?.(view),
  }
}

test('replyImage mounts both placeholder and loaded image states in VRUI', () => {
  const { ctx, setMediaView } = fakeContext()
  const images = chatImages(ctx)
  const host = document.createElement('div')
  const unmount = mount(host, images.replyImage('thread-1')('https://example.com/photo.png', 'Sample photo'))

  const box = host.firstElementChild
  expect(box).not.toBeNull()
  expect(box?.querySelector('img')).toBeNull()
  expect(box?.textContent).toContain('Sample photo')

  setMediaView({
    image: (_source, _thread, options) => {
      const element = document.createElement('img')
      element.src = 'https://example.com/photo.png'
      element.alt = options?.alt ?? ''
      return element
    },
    video: () => document.createElement('div'),
    remember: () => {},
  })

  const img = box?.querySelector('img')
  expect(img).not.toBeNull()
  expect(img?.getAttribute('src')).toBe('https://example.com/photo.png')
  expect(img?.getAttribute('alt')).toBe('Sample photo')

  unmount()
})
