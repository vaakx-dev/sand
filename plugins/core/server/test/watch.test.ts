import type { Entry, Sessions } from '@sand/chats/contract'
import { createHandlers, wireEvent } from '@sand/host-hub/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { sessionEntriesRead, sessionOpen, sessionPage } from '../src/contract'
import { pagingRequests } from '../src/requests/paging'
import { broadcastToWatchers } from '../src/socket/forward'
import type { Socket } from '../src/socket/sockets'
import { createWatchers } from '../src/stream/watch'

test('scoped broadcasts follow focus and explicit watches without reaching unrelated sockets', () => {
  const watchers = createWatchers<Socket>()
  const focused = {} as Socket
  const watching = {} as Socket
  const away = {} as Socket
  watchers.focus(focused, 'chat')
  watchers.watch(watching, ['chat'])
  watchers.focus(away, 'other')
  const peers = [focused, watching, away]
  const received: boolean[][] = []
  const broadcast = broadcastToWatchers((_event, _payload, to) => {
    received.push(peers.map(peer => !to || to(peer)))
  }, watchers.sees)
  const update = { ...wireEvent('script.update'), watching: 'chat' }
  broadcast(update, {})
  watchers.forget(watching)
  broadcast({ ...update, id: 'context.change' }, ['chat', {}])
  broadcast(wireEvent('global'), {})
  expect(received).toEqual([[true, true, false], [true, false, false], [true, true, true]])
})

test('older and inactive tail previews hydrate by id while the running turn stays full', async () => {
  const app = createApp()
  const wire = createHandlers()
  const caller = { kind: 'browser', device: 'pc' } as const
  const session = 'chat'
  const result = (id: string, parent: string | null, seq: number): Entry => ({
    id, parent, session, at: seq, seq, type: 'message',
    data: { role: 'user', content: [{ type: 'tool_result', callId: id, content: [{ type: 'text', text: id.repeat(500) }] }] },
  })
  const old = result('old', null, 1)
  const ask = { ...old, id: 'ask', parent: old.id, seq: 2, data: { role: 'user', content: [{ type: 'text', text: 'run' }] } }
  const latest = result('latest', ask.id, 3)
  const chat = {
    id: session,
    page: (before?: string) => before === ask.id ? { entries: [old], more: false } : { entries: [ask, latest], more: true },
    entriesById: (ids: string[]) => ids.map(id => [old, latest].find(entry => entry.id === id)),
    carried: () => [],
  }
  const sessions = { require: () => chat } as unknown as Sessions
  let running = false
  const stop = pagingRequests(app, sessions, wire, () => running ? { live: [], tools: {} } : undefined)
  try {
    const tail = await wire.ask(sessionOpen, { session }, caller)
    expect(tail.entries).toEqual([ask, expect.objectContaining({ id: latest.id, slim: true })])
    const page = await wire.ask(sessionPage, { session, before: ask.id }, caller)
    expect(page.entries).toEqual([expect.objectContaining({ id: old.id, slim: true })])
    expect(await wire.ask(sessionEntriesRead, { session, entries: [latest.id, old.id] }, caller)).toEqual([latest, old])
    running = true
    expect((await wire.ask(sessionOpen, { session }, caller)).entries).toEqual([ask, latest])
  } finally {
    stop()
    await app.dispose()
  }
})

test('an unwatched socket that has not focused or watched sees nothing', () => {
  const watchers = createWatchers<string>()
  expect(watchers.sees('peer', 'any-session')).toBe(false)
})

test('a socket sees its focus and the threads it watches, and nothing else', () => {
  const watchers = createWatchers<string>()
  watchers.focus('page', 'current')
  watchers.watch('page', ['side', 'other'])
  expect(watchers.sees('page', 'current')).toBe(true)
  expect(watchers.sees('page', 'side')).toBe(true)
  expect(watchers.sees('page', 'other')).toBe(true)
  expect(watchers.sees('page', 'unrelated')).toBe(false)
})

test('each watch request replaces the set and leaves the focus alone', () => {
  const watchers = createWatchers<string>()
  watchers.focus('page', 'current')
  watchers.watch('page', ['side'])
  watchers.watch('page', ['other'])
  expect(watchers.sees('page', 'side')).toBe(false)
  expect(watchers.sees('page', 'other')).toBe(true)
  expect(watchers.sees('page', 'current')).toBe(true)
  watchers.focus('page', 'next')
  expect(watchers.sees('page', 'other')).toBe(true)
})

test('watching is not focusing, and a closed socket forgets its watches', () => {
  const watchers = createWatchers<string>()
  watchers.focus('page', 'current')
  watchers.watch('page', ['side'])
  expect(watchers.focused('side')).toBe(false)
  expect(watchers.focused('current')).toBe(true)
  watchers.forget('page')
  watchers.focus('page', undefined)
  expect(watchers.sees('page', 'side')).toBe(false)
})

test('other sockets keep their own watches', () => {
  const watchers = createWatchers<string>()
  watchers.focus('one', undefined)
  watchers.focus('two', undefined)
  watchers.watch('one', ['side'])
  expect(watchers.sees('one', 'side')).toBe(true)
  expect(watchers.sees('two', 'side')).toBe(false)
})
