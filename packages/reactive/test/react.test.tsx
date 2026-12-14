import { afterEach, beforeEach, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { derive, sig, useComputed, useSignal } from '../src'

let container: HTMLElement
let root: Root
let restoreGlobals: (() => void) | undefined

beforeEach(() => {
  const dom = parseHTML('<!doctype html><html><body><div id="app"></div></body></html>')
  const prevWindow = (globalThis as Record<string, unknown>).window
  const prevDocument = (globalThis as Record<string, unknown>).document
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    Node: dom.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  container = dom.document.getElementById('app')!
  root = createRoot(container)
  restoreGlobals = () => {
    if (prevWindow === undefined) Reflect.deleteProperty(globalThis, 'window')
    else Object.assign(globalThis, { window: prevWindow })
    if (prevDocument === undefined) Reflect.deleteProperty(globalThis, 'document')
    else Object.assign(globalThis, { document: prevDocument })
    if (prevAct === undefined) Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
    else Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: prevAct })
  }
})

afterEach(async () => {
  await act(async () => {
    root.unmount()
  })
  restoreGlobals?.()
})

test('useSignal subscribes React components to Sig and Derive updates', async () => {
  const count = sig(1)
  const label = derive(() => `count:${count.get()}`)

  function Counter() {
    const raw = useSignal(count)
    const text = useSignal(label)
    return (
      <div>
        <span data-testid="raw">{raw}</span>
        <span data-testid="label">{text}</span>
      </div>
    )
  }

  await act(async () => {
    root.render(<Counter />)
  })

  expect(container.querySelector('[data-testid="raw"]')?.textContent).toBe('1')
  expect(container.querySelector('[data-testid="label"]')?.textContent).toBe('count:1')

  await act(async () => {
    count.set(7)
  })

  expect(container.querySelector('[data-testid="raw"]')?.textContent).toBe('7')
  expect(container.querySelector('[data-testid="label"]')?.textContent).toBe('count:7')
  label.dispose()
})

test('useComputed tracks multiple signals and avoids unnecessary re-renders', async () => {
  const first = sig(2)
  const second = sig(3)
  let renders = 0

  function SumParity() {
    renders++
    const even = useComputed(() => (first.get() + second.get()) % 2 === 0)
    return <span data-testid="even">{even ? 'even' : 'odd'}</span>
  }

  await act(async () => {
    root.render(<SumParity />)
  })

  expect(container.querySelector('[data-testid="even"]')?.textContent).toBe('odd')
  const rendersAfterMount = renders

  await act(async () => {
    first.set(4)
  })
  expect(container.querySelector('[data-testid="even"]')?.textContent).toBe('odd')
  expect(renders).toBe(rendersAfterMount)

  await act(async () => {
    second.set(4)
  })
  expect(container.querySelector('[data-testid="even"]')?.textContent).toBe('even')
  expect(renders).toBeGreaterThan(rendersAfterMount)
})
