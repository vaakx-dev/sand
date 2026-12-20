import { expect, test } from 'bun:test'
import { cached } from '../src/cache'

test('reading a cached page protects it from eviction without extending its lifetime', async () => {
  let now = 0
  const read = cached(async key => `${key} at ${now}`, 2, () => now)
  const signal = new AbortController().signal
  await read('one', signal)
  await read('two', signal)
  now = 1000
  expect(await read('one', signal)).toBe('one at 0')
  await read('three', signal)
  expect(await read('one', signal)).toBe('one at 0')
  expect(await read('two', signal)).toBe('two at 1000')
  now = 300_000
  expect(await read('one', signal)).toBe('one at 300000')
})
