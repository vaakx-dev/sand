import { expect, test } from 'bun:test'
import { sig } from '@sand/reactive'
import { testPage } from '@sand/reactive/test'
import { act } from 'react'
import type { ThemeState } from '../src/contract'
import { trialCard } from '../src/web/chat/card'

test('a trial releases its clock on expiry or unmount and releases the media listener on unmount', async () => {
  await using page = testPage()
  const listeners = new Set<EventListener>()
  const timers = new Set<() => void>()
  const query = {
    matches: true,
    addEventListener: (_name: string, fn: EventListener) => listeners.add(fn),
    removeEventListener: (_name: string, fn: EventListener) => listeners.delete(fn),
  }
  page.install({
    matchMedia: () => query,
    setInterval: (tick: () => void) => { timers.add(tick); return tick },
    clearInterval: (tick: () => void) => timers.delete(tick),
  })
  const theme = { name: 'Dusk' }
  const trial = { id: 'preview', previous: null, until: Date.now() + 30_000 }
  const state = sig<ThemeState | null>({ theme, updated: 0, trial })
  const model = { state, saved: state.map(value => value?.theme ?? null), decide: async () => {} }
  const card = trialCard({ image: () => null }, model, { trial: trial.id, theme, previous: null }, 'example')
  await page.render(card)
  expect(page.host.querySelectorAll('button')).toHaveLength(2)
  expect([timers.size, listeners.size]).toEqual([1, 1])
  await act(async () => state.set({ theme: null, updated: 1 }))
  expect(page.host.querySelectorAll('button')).toHaveLength(0)
  expect(timers.size).toBe(0)
  await act(async () => state.set({ theme, updated: 2, trial }))
  expect(timers.size).toBe(1)
  await page.render(null)
  expect([timers.size, listeners.size]).toEqual([0, 0])
  state.set({ theme, updated: 3, trial: { ...trial, until: Date.now() - 1 } })
  await page.render(card)
  expect(page.host.querySelectorAll('button')).toHaveLength(0)
  expect(timers.size).toBe(0)
})
