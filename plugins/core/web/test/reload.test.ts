import { pageBuild, wire, wireHello, type Wire } from '@sand/devices-contract'
import { helloReloadEpoch } from '@sand/host-hub/contract'
import { afterEach, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { reloadOnNewBuild } from '../src/boot/reload'
import { helloWebBuild, SHELL_CACHE, webBuild } from '../src/contract'

const originalCaches = globalThis.caches
const originalLocation = globalThis.location

afterEach(() => {
  Object.defineProperty(globalThis, 'caches', { value: originalCaches, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'location', { value: originalLocation, configurable: true, writable: true })
})

test('reloadOnNewBuild evicts cached shell before calling location.reload', async () => {
  const events: string[] = []
  const fakeCaches = {
    open: async (name: string) => {
      expect(name).toBe(SHELL_CACHE)
      return {
        delete: async (path: string) => {
          events.push(`delete:${path}`)
          return true
        },
      }
    },
  }
  Object.defineProperty(globalThis, 'caches', { value: fakeCaches, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'location', {
    value: {
      reload: () => {
        events.push('reload')
      },
    },
    configurable: true,
    writable: true,
  })

  const app = createApp()
  let onBuild: ((id: string) => void) | undefined
  app.provide(wire, {
    on: (event: unknown, listener: (id: string) => void) => {
      if (event === webBuild) onBuild = listener
      return () => {}
    },
    hello: (field: unknown) => (field === helloWebBuild ? 'build-2' : undefined),
  } as unknown as Wire)

  reloadOnNewBuild(app, 'build-1')
  expect(await app.get(pageBuild)?.current()).toBe(true)

  onBuild?.('build-2')
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(events).toEqual(['delete:/', 'reload'])

  events.length = 0
  app.emit(wireHello)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(events).toEqual(['delete:/', 'reload'])
})

test('reloadOnNewBuild reloads when helloReloadEpoch advances even with an unchanged web.build hash', async () => {
  const events: string[] = []
  Object.defineProperty(globalThis, 'caches', {
    value: {
      open: async (name: string) => {
        expect(name).toBe(SHELL_CACHE)
        return {
          delete: async (path: string) => {
            events.push(`delete:${path}`)
            return true
          },
        }
      },
    },
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'location', {
    value: { reload: () => events.push('reload') },
    configurable: true,
    writable: true,
  })

  let epoch = '0:boot-1'
  const app = createApp()
  app.provide(wire, {
    on: () => () => {},
    hello: (field: unknown) => {
      if (field === helloWebBuild) return 'build-1'
      if (field === helloReloadEpoch) return epoch
      return undefined
    },
  } as unknown as Wire)

  reloadOnNewBuild(app, 'build-1')

  app.emit(wireHello)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(events).toEqual([])

  app.emit(wireHello)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(events).toEqual([])

  epoch = '1:boot-2'
  app.emit(wireHello)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(events).toEqual(['delete:/', 'reload'])
})
