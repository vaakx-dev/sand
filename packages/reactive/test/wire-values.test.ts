import { expect, test } from 'bun:test'
import { wireEvent } from '@sand/host-hub/contract'
import { effect } from '@vaakx-dev/vrui'
import { createApp } from 'drydock'
import { wireValues } from '../src/wire-values'

test('wireValues notifies only subscribers of the changed key', async () => {
  const change = wireEvent<{ key: string; value: number }>('test.value.change')
  const listeners = new Set<(payload: { key: string; value: number }) => void>()
  const wire = {
    ready: () => true,
    on: (_event: unknown, handler: (payload: { key: string; value: number }) => void) => {
      listeners.add(handler)
      return () => listeners.delete(handler)
    },
  } as unknown as Parameters<typeof wireValues>[1]

  const ctx = createApp()
  const read = wireValues(ctx, wire, {
    key: (id: string) => id,
    read: async (id: string) => (id === 'a' ? 1 : 10),
    change,
    changed: payload => [payload.key, payload.value],
  })

  const seenA: (number | undefined)[] = []
  const seenB: (number | undefined)[] = []
  const stopA = effect(() => {
    seenA.push(read('a'))
  })
  const stopB = effect(() => {
    seenB.push(read('b'))
  })

  await Promise.resolve()
  await Promise.resolve()

  const beforeB = seenB.length
  for (const listener of listeners) listener({ key: 'a', value: 2 })
  for (const listener of listeners) listener({ key: 'a', value: 3 })

  expect(seenA.at(-1)).toBe(3)
  expect(seenB.at(-1)).toBe(10)
  expect(seenB.length).toBe(beforeB)

  stopA()
  stopB()
})
