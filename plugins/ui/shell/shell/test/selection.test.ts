import { expect, test } from 'bun:test'
import { derive, effect, sig } from '@vaakx-dev/vrui'
import type { Route } from '../src/contract'
import { routeSelection } from '../src/history'

test('routeSelection notifies only the previous and next route across 500 subscribed rows', () => {
  const current = sig<Route>({ kind: 'thread', id: 'thread-0' })
  const isCurrent = routeSelection(derive(() => current.get()))

  const notifications = new Array<number>(500).fill(0)
  const states = new Array<boolean>(500).fill(false)
  const disposers = notifications.map((_, index) => {
    const route: Route = { kind: 'thread', id: `thread-${index}` }
    return effect(() => {
      states[index] = isCurrent(route)
      notifications[index]!++
    })
  })

  expect(states[0]).toBe(true)
  expect(states[1]).toBe(false)

  notifications.fill(0)
  current.set({ kind: 'thread', id: 'thread-250' })

  expect(states[0]).toBe(false)
  expect(states[250]).toBe(true)
  expect(notifications[0]).toBe(1)
  expect(notifications[250]).toBe(1)
  expect(notifications.reduce((sum, count) => sum + count, 0)).toBe(2)

  for (const stop of disposers) stop()
})

test('routeSelection matches kind-only and tabbed routes accurately', () => {
  const current = sig<Route>({ kind: 'settings', id: 'theme', tab: 'colors' })
  const isCurrent = routeSelection(derive(() => current.get()))

  expect(isCurrent({ kind: 'settings' })).toBe(true)
  expect(isCurrent({ kind: 'settings', id: 'theme' })).toBe(true)
  expect(isCurrent({ kind: 'settings', id: 'theme', tab: 'colors' })).toBe(true)
  expect(isCurrent({ kind: 'settings', id: 'theme', tab: 'css' })).toBe(false)
  expect(isCurrent({ kind: 'settings', id: 'other' })).toBe(false)

  current.set({ kind: 'settings', id: 'theme', tab: 'css' })
  expect(isCurrent({ kind: 'settings', id: 'theme', tab: 'colors' })).toBe(false)
  expect(isCurrent({ kind: 'settings', id: 'theme', tab: 'css' })).toBe(true)
  expect(isCurrent({ kind: 'settings', id: 'theme' })).toBe(true)
})
