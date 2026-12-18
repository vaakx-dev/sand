import { parseHTML } from 'linkedom'
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

export function testPage() {
  const { document, window, HTMLElement, Node } = parseHTML('<html><body><main></main></body></html>')
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const install = (entries: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(entries)) {
      if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
  }
  install({ window, document, HTMLElement, Node, IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.querySelector('main')!
  const root = createRoot(host)
  return {
    host,
    install,
    render: (node: ReactNode) => act(async () => root.render(node)),
    async [Symbol.asyncDispose]() {
      try {
        await act(async () => root.unmount())
      } finally {
        for (const [key, descriptor] of previous) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor)
          else Reflect.deleteProperty(globalThis, key)
        }
      }
    },
  }
}
