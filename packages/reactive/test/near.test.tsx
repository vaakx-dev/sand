import { expect, test } from 'bun:test'
import { act, useCallback, useState } from 'react'
import { collectScope, disposeAll, onceNearView } from '../src'
import { testPage } from './dom'

test('a frame stays mounted across the near edge, unloads far away and can mount again', async () => {
  await using page = testPage()
  const edges = new Map<string, (visible: boolean) => void>()
  class Observer {
    constructor(readonly notify: IntersectionObserverCallback, readonly options: IntersectionObserverInit) {}
    observe(target: Element) {
      edges.set(this.options.rootMargin!, isIntersecting => this.notify([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver))
    }
    disconnect() {
      edges.delete(this.options.rootMargin!)
    }
  }
  page.install({ IntersectionObserver: Observer })
  function Frame() {
    const [near, setNear] = useState(false)
    const observe = useCallback((box: HTMLDivElement | null) => {
      if (!box) return
      const { scope } = collectScope(() => onceNearView(box, () => setNear(true), () => setNear(false)))
      return () => disposeAll(scope)
    }, [])
    return <div ref={observe}>{near && <iframe />}</div>
  }
  await page.render(<Frame />)
  const cross = (margin: string, visible: boolean) => act(async () => edges.get(margin)!(visible))
  const frame = () => page.host.querySelector('iframe')
  await cross('2400px', true)
  expect(frame()).toBeNull()
  await cross('800px', true)
  const mounted = frame()
  expect(mounted).not.toBeNull()
  await cross('800px', false)
  expect(frame()).toBe(mounted)
  await cross('2400px', false)
  expect(frame()).toBeNull()
  await cross('800px', true)
  expect(frame()).not.toBeNull()
  await page.render(null)
  expect(edges.size).toBe(0)
})
