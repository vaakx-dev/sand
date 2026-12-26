import { collectScope, disposeAll } from '@sand/reactive'
import { testPage } from '@sand/reactive/test'
import { expect, test } from 'bun:test'
import { keyboardArea } from '../src/viewport'

test('keyboard events publish only the latest changed geometry per frame', async () => {
  await using page = testPage()
  const viewport = Object.assign(new EventTarget(), { scale: 1, height: 500, offsetTop: 0 })
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  page.install({
    innerHeight: 800,
    visualViewport: viewport,
    requestAnimationFrame: (fn: FrameRequestCallback) => {
      frames.set(++id, fn)
      return id
    },
    cancelAnimationFrame: (handle: number) => frames.delete(handle),
  })
  const { value: area, scope } = collectScope(keyboardArea)
  try {
    viewport.dispatchEvent(new Event('resize'))
    viewport.offsetTop = 12
    viewport.dispatchEvent(new Event('scroll'))
    expect(area.get()).toBeUndefined()
    expect(frames.size).toBe(1)
    frames.get(id)!(0)
    const first = area.get()
    expect(first).toEqual({ top: 12, height: 500 })
    viewport.dispatchEvent(new Event('resize'))
    frames.get(id)!(16)
    expect(area.get()).toBe(first)
    viewport.height = 800
    viewport.dispatchEvent(new Event('resize'))
    frames.get(id)!(32)
    expect(area.get()).toBeUndefined()
    viewport.dispatchEvent(new Event('scroll'))
  } finally {
    disposeAll(scope)
  }
  expect(frames.size).toBe(0)
})
