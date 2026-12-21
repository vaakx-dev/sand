import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { MediaView } from '@sand/media/web/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
import type { TranscriptContext } from '../src/context'

const { document, window } = parseHTML('<html><body></body></html>')

let chatImages: typeof import('../src/image').chatImages
const DOM_GLOBALS = ['document', 'window', 'customElements', 'Node', 'Element', 'HTMLElement', 'SVGElement', 'DocumentFragment', 'Comment', 'Text'] as const

beforeAll(async () => {
  Object.assign(globalThis, {
    document,
    window,
    customElements: window.customElements,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    DocumentFragment: window.DocumentFragment,
    Comment: window.Comment,
    Text: window.Text,
  })
  chatImages = (await import('../src/image')).chatImages
})

afterAll(async () => {
  await new Promise<void>(resolve => setImmediate(resolve))
  for (const name of DOM_GLOBALS) {
    Reflect.deleteProperty(globalThis, name)
  }
})

function fakeContext() {
  let onMediaView: ((found: MediaView | undefined) => void) | undefined
  const ctx = {
    kit: {
      metaLine: (text: string) => text,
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

test('replyImage mounts both placeholder and loaded image states', () => {
  const { ctx, setMediaView } = fakeContext()
  const images = chatImages(ctx)
  const host = document.createElement('div')
  const root = createRoot(host)
  flushSync(() => root.render(images.replyImage('thread-1')('https://example.com/photo.png', 'Sample photo')))

  const box = host.firstElementChild
  expect(box).not.toBeNull()
  expect(box?.querySelector('img')).toBeNull()
  expect(box?.textContent).toContain('Sample photo')

  flushSync(() =>
    setMediaView({
      image: (_source, _thread, options) => createElement('img', { src: 'https://example.com/photo.png', alt: options?.alt ?? '' }),
      video: () => null,
      download: async () => {},
      remember: () => {},
    }),
  )

  const img = box?.querySelector('img')
  expect(img).not.toBeNull()
  expect(img?.getAttribute('src')).toBe('https://example.com/photo.png')
  expect(img?.getAttribute('alt')).toBe('Sample photo')

  root.unmount()
})
