import { expect, test } from 'bun:test'
import { pageBuild } from '@sand/devices-contract'
import { createApp, scopeError } from 'drydock'
import { lazyValues } from '../src/lazy'

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

const appOnBuild = (sameBuild: boolean) => {
  const ctx = createApp()
  const reported: unknown[] = []
  ctx.on(scopeError, (_scope, error) => void reported.push(error))
  ctx.provide(pageBuild, { current: async () => sameBuild })
  return { ctx, reported }
}

const failingOnce = () => {
  let attempts = 0
  return () => (++attempts === 1 ? Promise.reject(new Error('Failed to fetch module')) : Promise.resolve('page body'))
}

test('a lazy value loads on first read, settles empty when loading fails, and loads again on prefetch', async () => {
  const { ctx, reported } = appOnBuild(true)
  const values = lazyValues<string>(ctx)
  const load = failingOnce()

  expect(values.settled(load)).toBe(false)
  await settle()
  expect(values.settled(load)).toBe(true)
  expect(values.value(load)).toBeUndefined()
  expect(reported).toHaveLength(1)

  values.prefetch(load)
  expect(values.settled(load)).toBe(false)
  await settle()
  expect(values.value(load)).toBe('page body')
})

test('a load that fails because the page is from an older build is left to the reload', async () => {
  const { ctx, reported } = appOnBuild(false)
  const values = lazyValues<string>(ctx)
  const load = failingOnce()

  values.prefetch(load)
  await settle()
  expect(values.settled(load)).toBe(true)
  expect(reported).toHaveLength(0)
})
