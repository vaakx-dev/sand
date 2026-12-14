import { afterAll, beforeAll, expect, test } from 'bun:test'
import { pageBuild } from '@sand/devices-contract'
import { lazyValues, registerReactiveBridge } from '@sand/reactive'
import { derive, sig, type Sig } from '@vaakx-dev/vrui'
import { createApp, scopeError } from 'drydock'
import type { Place } from '../src/address'
import { HOLD_MS, stagedRoute } from '../src/stage'

const settle = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

let stopBridge: (() => void) | undefined

beforeAll(() => {
  const mirrors = new WeakMap<object, Sig<number>>()
  stopBridge = registerReactiveBridge({
    track(signal) {
      let mirror = mirrors.get(signal)
      if (!mirror) {
        mirror = sig(0)
        mirrors.set(signal, mirror)
      }
      mirror.get()
    },
    notify(signal) {
      mirrors.get(signal)?.update(value => value + 1)
    },
    dispose(signal) {
      mirrors.get(signal)?.dispose()
      mirrors.delete(signal)
    },
  })
  Object.assign(globalThis, {
    window: {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    },
  })
})

afterAll(async () => {
  stopBridge?.()
  await settle(HOLD_MS)
  Reflect.deleteProperty(globalThis, 'window')
})

const stage = () => {
  const ctx = createApp()
  ctx.provide(pageBuild, { current: async () => true })
  ctx.on(scopeError, () => {})
  const bodies = lazyValues<string>(ctx)
  const pending = new Map<string, PromiseWithResolvers<string>>()
  const loads = new Map<string, () => Promise<string> | string>([['chat', () => 'chat body']])
  const lazy = (kind: string) => {
    loads.set(kind, () => {
      const next = Promise.withResolvers<string>()
      pending.set(kind, next)
      return next.promise
    })
  }
  const loadOf = (kind: string) => loads.get(kind)!
  const place = sig<Place>({ route: { kind: 'chat' }, depth: 0 })
  const shown = stagedRoute({
    place,
    requested: derive(() => place.get().route),
    ready: route => bodies.settled(loadOf(route.kind)),
    prefetch: route => bodies.prefetch(loadOf(route.kind)),
  })
  return {
    lazy,
    go: (kind: string) => place.set({ route: { kind }, depth: 1 }),
    load: (kind: string) => pending.get(kind)!.resolve(`${kind} body`),
    fail: (kind: string) => pending.get(kind)!.reject(new Error('chunk missing')),
    shown: () => shown.get().kind,
  }
}

test('the shown screen stays until the latest requested one is ready', async () => {
  const shell = stage()
  shell.lazy('settings')
  shell.lazy('usage')

  shell.go('settings')
  shell.go('usage')
  expect(shell.shown()).toBe('chat')

  shell.load('settings')
  await settle()
  expect(shell.shown()).toBe('chat')

  shell.load('usage')
  await settle()
  expect(shell.shown()).toBe('usage')
})

test('a failed load lets navigation through, and going there again loads it again', async () => {
  const shell = stage()
  shell.lazy('settings')

  shell.go('settings')
  shell.fail('settings')
  await settle()
  expect(shell.shown()).toBe('settings')

  shell.go('chat')
  shell.go('settings')
  expect(shell.shown()).toBe('chat')
  shell.load('settings')
  await settle()
  expect(shell.shown()).toBe('settings')
})

test('a load that never settles is shown empty once the hold runs out', async () => {
  const shell = stage()
  shell.lazy('settings')

  shell.go('settings')
  await settle(HOLD_MS / 2)
  expect(shell.shown()).toBe('chat')
  await settle(HOLD_MS)
  expect(shell.shown()).toBe('settings')
})

test('going back during a hold shows the earlier screen and drops the pending one', async () => {
  const shell = stage()
  shell.lazy('settings')

  shell.go('settings')
  shell.go('chat')
  expect(shell.shown()).toBe('chat')

  shell.load('settings')
  await settle(HOLD_MS * 1.5)
  expect(shell.shown()).toBe('chat')
})
