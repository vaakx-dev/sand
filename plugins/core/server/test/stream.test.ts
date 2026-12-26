import type { LLMEvent } from '@sand/accounts/contract'
import { wireEvent, type WireHost } from '@sand/host-hub/contract'
import { expect, test } from 'bun:test'
import type { ServerContext } from '../src/context'
import type { Socket } from '../src/socket/sockets'
import { createStream } from '../src/stream/stream'

function fixture(replay?: (send: WireHost['broadcast']) => void) {
  const socket = {} as Socket
  const frames: { name: string; payload: [string, unknown] }[] = []
  let emit!: (event: LLMEvent, session: { id: string }) => void
  let pending = [{ id: 'queued' }]
  let n = 0
  const ctx = {
    on(_event: unknown, push: typeof emit) { emit = push },
    effect() {},
    get: () => ({ open: (id: string) => ({ id, seen: true, snoozed: null }) }),
    waterfall: async (_event: unknown, opened: { send?: WireHost['broadcast'] }) => {
      if (opened.send) replay?.(opened.send)
      return { pending }
    },
  } as unknown as ServerContext
  const stream = createStream(ctx, (_, frame, to) => {
    expect(to(socket)).toBe(true)
    expect(to({} as Socket)).toBe(false)
    frames.push(JSON.parse(frame()))
  }, {
    sent: turn => ({ turn, n: ++n }),
    snapshot: turn => ({ live: [], tools: {}, mark: { turn, n } }),
  })
  return { socket, stream, frames, clearPending: () => { pending = [] }, delta: () => emit({ type: 'text', index: 0, text: 'a' }, { id: 'chat' }) }
}

test('repeated focus and watch flush live deltas then replay once per requested session', async () => {
  const { stream, socket, frames, delta } = fixture()
  await stream.focus(socket, 'chat')
  delta()
  delta()
  await stream.focus(socket, 'chat')
  delta()
  delta()
  stream.watch(socket, ['chat', 'chat'])
  stream.watch(socket, ['chat', 'chat'])
  expect(frames.filter(frame => frame.name === 'live.snapshot').map(frame => frame.payload)).toEqual(
    [0, 2, 4, 4].map(n => ['chat', { live: [], tools: {}, mark: { turn: 'chat', n } }]),
  )
})

test('focus and watch deliver session snapshots only to the joining socket', async () => {
  const update = wireEvent<[string, string]>('run.snapshot')
  const { stream, socket, frames } = fixture(send => send(update, ['chat', 'current']))
  await stream.focus(socket, 'chat')
  await stream.focus(socket, undefined)
  stream.watch(socket, ['chat', 'chat'])
  expect(frames.filter(frame => frame.name === update.id).map(frame => frame.payload)).toEqual([['chat', 'current'], ['chat', 'current']])
})

test('a cold focus skips empty pending state but a reconnect clears stale items', async () => {
  const { stream, socket, frames, clearPending } = fixture()
  clearPending()
  await stream.focus(socket, 'chat', true)
  expect(frames.some(frame => frame.name === 'turn.pending')).toBe(false)
  stream.forget(socket)
  await stream.focus(socket, 'chat')
  expect(frames.filter(frame => frame.name === 'turn.pending').map(frame => frame.payload)).toEqual([['chat', []]])
})

test('returning to a loaded thread clears pending items removed while away', async () => {
  const { stream, socket, frames, clearPending } = fixture()
  await stream.focus(socket, 'chat', true)
  await stream.focus(socket, undefined)
  clearPending()
  await stream.focus(socket, 'chat')
  expect(frames.filter(frame => frame.name === 'turn.pending').map(frame => frame.payload)).toEqual([
    ['chat', [{ id: 'queued' }]], ['chat', []],
  ])
})

test('unwatched deltas do not advance the stream mark before a late focus or watch', async () => {
  const { stream, socket, frames, delta } = fixture()
  delta()
  delta()
  await stream.focus(socket, 'chat')
  stream.forget(socket)
  delta()
  stream.watch(socket, ['chat'])
  expect(frames.filter(frame => frame.name === 'live.snapshot').map(frame => frame.payload[1])).toEqual([
    { live: [], tools: {}, mark: { turn: 'chat', n: 0 } },
    { live: [], tools: {}, mark: { turn: 'chat', n: 0 } },
  ])
  delta()
  expect(frames.at(-1)?.name).toBe('llm.event')
})
