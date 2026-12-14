import { mountReact } from '@sand/ui'
import { afterEach } from 'bun:test'
import { flushSync } from 'react-dom'
import type { ReactElement } from 'react'

const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
})

export function mount(content: ReactElement) {
  const host = document.body
  flushSync(() => disposers.push(mountReact(content, host, { withProvider: false })))
  return host
}
