import { expect, test } from 'bun:test'
import type { Runtimes } from '@sand/host-runtimes/contract'
import { createClient } from '../src/client'
import { type Caller, type HubSocket, helloField, helloReloadEpoch, wireEvent } from '../src/contract'
import { createGreetings } from '../src/greetings'
import { mergeHello } from '../src/hello'
import { createHub } from '../src/hub'

const socketStub = (frames: string[] = []): HubSocket => ({
  send: raw => frames.push(raw),
  close() {},
  terminate() {},
})

test('mergeHello diffs cacheable host greetings per field while keeping per-socket greetings fresh', () => {
  const greetings = createGreetings()
  const routesField = helloField<string[]>('routes')
  const sessionField = helloField<string>('session')
  let routes = ['https://a.example']

  greetings.greet(routesField, () => routes)
  greetings.greet(sessionField, (_caller, _socket) => 'tok-1')

  const client = createClient(socketStub(), { device: 'phone', kind: 'phone' })
  const runtimeHello = { tag: 'rt-1', tags: { models: 'm-hash' }, fresh: { active: [] }, shared: { models: ['a'] } }

  const first = mergeHello(runtimeHello, [], greetings.values(client))
  expect(first.fresh.session).toBe('tok-1')
  expect(first.shared).toEqual({ models: ['a'], routes: ['https://a.example'] })
  expect(first.tags?.routes).toBeDefined()

  const unchanged = mergeHello({ tag: 'rt-1', tags: { models: 'm-hash' }, fresh: { active: [] } }, [], greetings.values(client), {
    tag: first.tag,
    tags: first.tags,
  })
  expect(unchanged.shared).toBeUndefined()
  expect(unchanged.fresh.session).toBe('tok-1')
  expect(unchanged.tag).toBe(first.tag)

  routes = ['https://b.example']
  const updated = mergeHello({ tag: 'rt-1', tags: { models: 'm-hash' }, fresh: { active: [] } }, [], greetings.values(client), {
    tag: first.tag,
    tags: first.tags,
  })
  expect(updated.shared).toEqual({ routes: ['https://b.example'] })
  expect(updated.tag).not.toBe(first.tag)
})

test('hub.tell delivers only to the matching caller and ignores it after close', async () => {
  const runtimes: Runtimes = {
    current: () => undefined,
    live: () => [],
    wait: async () => undefined,
    swap: async () => false,
    retire: async () => {},
    swapped: () => undefined,
    status: () => {
      throw new Error('not used')
    },
    tell: () => false,
  }
  const { hub, dispose } = createHub(runtimes, () => {})
  const firstFrames: string[] = []
  const secondFrames: string[] = []
  const firstSocket = socketStub(firstFrames)
  const secondSocket = socketStub(secondFrames)
  const ping = wireEvent<string>('test.ping')

  hub.open(firstSocket, { device: 'd1', kind: 'browser' })
  hub.open(secondSocket, { device: 'd2', kind: 'browser' })

  const request = Promise.withResolvers<Caller>()
  hub.handle(
    { kind: 'request', id: 'who', input: () => ({ '~standard': { version: 1, vendor: 't', validate: value => ({ value }) } }), callers: 'any', place: 'home' },
    (_input, caller) => {
      request.resolve(caller)
      return 'ok'
    },
  )
  hub.message(firstSocket, JSON.stringify({ type: 'who', id: 1, input: {} }))
  const caller = await request.promise
  hub.tell(caller, ping, 'only-first')
  expect(firstFrames.some(raw => raw.includes('"only-first"'))).toBe(true)
  expect(secondFrames.some(raw => raw.includes('"only-first"'))).toBe(false)

  hub.close(firstSocket)
  const beforeCount = firstFrames.length
  hub.tell(caller, ping, 'after-close')
  expect(firstFrames).toHaveLength(beforeCount)
  dispose()
})

test('hub compresses frames at or above the threshold and skips tiny frames', async () => {
  const sent: { raw: string; compress: boolean | undefined }[] = []
  const socket: HubSocket = {
    send: (raw, compress) => sent.push({ raw, compress }),
    close() {},
    terminate() {},
  }
  const runtimes: Runtimes = {
    current: () => undefined,
    live: () => [],
    wait: async () => undefined,
    swap: async () => false,
    retire: async () => {},
    swapped: () => undefined,
    status: () => {
      throw new Error('not used')
    },
    tell: () => false,
  }
  const { hub, dispose } = createHub(runtimes, () => {})
  const tiny = wireEvent<string>('test.tiny')
  const large = wireEvent<string>('test.large')

  hub.open(socket, { device: 'phone', kind: 'phone' })
  hub.broadcast(tiny, 'ok')
  hub.broadcast(large, 'x'.repeat(512))

  expect(sent).toHaveLength(2)
  expect(sent[0]!.compress).toBe(false)
  expect(sent[1]!.compress).toBe(true)
  dispose()
})

test('mergeHello always includes helloReloadEpoch in hello.fresh even when shared tags are unchanged', () => {
  const greetings = createGreetings()
  let epoch = '0:boot-1'
  greetings.greet(helloReloadEpoch, () => epoch, { fresh: true })

  const client = createClient(socketStub(), { device: 'browser', kind: 'browser' })
  const first = mergeHello({ tag: 'rt-1', tags: { models: 'm-1' }, fresh: { active: [] }, shared: { models: ['a'] } }, [], greetings.values(client))
  expect(first.fresh[helloReloadEpoch.id]).toBe('0:boot-1')

  epoch = '1:boot-2'
  const second = mergeHello({ tag: 'rt-1', tags: { models: 'm-1' }, fresh: { active: [] } }, [], greetings.values(client), {
    tag: first.tag,
    tags: first.tags,
  })
  expect(second.shared).toBeUndefined()
  expect(second.fresh[helloReloadEpoch.id]).toBe('1:boot-2')
})
