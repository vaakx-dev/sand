import { expect, test } from 'bun:test'
import { act } from 'react'
import { clock, collectScope, disposeAll, effect, useSignal } from '../src'
import { testPage } from './dom'

test('same-period clocks share visible time and release the last interval on unmount', async () => {
  await using page = testPage()
  const timers = new Map<number, number>()
  let id = 0
  page.install({
    setInterval: (_tick: () => void, ms: number) => timers.set(++id, ms) && id,
    clearInterval: (key: number) => timers.delete(key),
  })
  const model = collectScope(() => ({ now: clock(), minutes: clock(60_000) }))
  const now = model.value.now
  function DeviceStatus() {
    return <span>{useSignal(now)}</span>
  }
  expect(timers.size).toBe(0)
  await page.render(<DeviceStatus />)
  const other = clock()
  const stop = effect(() => { other.get() })
  const unsubscribe = model.value.minutes.subscribe(() => {})
  expect([...timers.values()]).toEqual([1000, 60_000])
  const hide = (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
    document.dispatchEvent(new window.Event('visibilitychange'))
  }
  hide(true)
  expect(timers.size).toBe(0)
  const previous = now.get()
  while (Date.now() === previous) await Bun.sleep(1)
  await act(async () => hide(false))
  expect(now.get()).toBeGreaterThan(previous)
  expect(page.host.textContent).toBe(String(now.get()))
  expect([...timers.values()]).toEqual([1000, 60_000])
  unsubscribe()
  stop()
  await Promise.resolve()
  expect([...timers.values()]).toEqual([1000])
  await page.render(null)
  expect(timers.size).toBe(0)
  await page.render(<DeviceStatus />)
  expect([...timers.values()]).toEqual([1000])
  disposeAll(model.scope)
  expect(timers.size).toBe(0)
})
