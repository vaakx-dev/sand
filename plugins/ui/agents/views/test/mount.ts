import type { ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { afterAll, afterEach, beforeAll } from 'bun:test'
import { parseHTML } from 'linkedom'

const { document, window } = parseHTML('<html><body></body></html>')
const globals = {
  document,
  window,
  customElements: window.customElements,
  IntersectionObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  Node: window.Node,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLSelectElement: window.HTMLSelectElement,
  SVGElement: window.SVGElement,
  DocumentFragment: window.DocumentFragment,
  Comment: window.Comment,
  Text: window.Text,
}
document.oninput = null
Object.assign(globalThis, globals)

let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
})

afterAll(async () => {
  await new Promise<void>(resolve => setImmediate(resolve))
  for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name)
})

const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
})

export function mount(content: ReactElement) {
  const host = document.body
  const root = createRoot(host)
  flushSync(() => root.render(content))
  disposers.push(() => root.unmount())
  return host
}
