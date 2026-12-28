import { unrecorded } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import type { Source } from '@sand/replay/contract'
import { tools } from '@sand/tools/contract'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { runtimeRelease } from '@sand/host-runtimes/contract'
import { ledger } from '@sand/ledger/contract'
import { stepPrepare } from '@sand/provider-threads/contract'
import { createTurnStore } from '../src/store/turns'
import { interruptedChats } from './restart-fixture'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

let home: string
let running: Sand[]

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'sand-turns-'))
  running = []
})

afterEach(async () => {
  for (const sand of running) await sand.stop()
  rmSync(home, { recursive: true, force: true })
})

const said = (text: string) => ({ type: 'text', text }) as const

const start = async (replies: Source['replies'] = []) => {
  const sand = await startSand([{ id: 'fake', models: ['m'], replies }], { home })
  running.push(sand)
  return sand
}

const stop = async (sand: Sand) => {
  running.splice(running.indexOf(sand), 1)
  await sand.stop()
}

const expireLeases = (set = '') => {
  const db = new Database(join(home, 'sand.db'))
  db.run(`update turns set lease = 0${set} where ended is null`)
  db.close()
}

test('a cold restart yields to idle chat reads and recovers each interrupted tool result once', async () => {
  const seed = await start()
  const idle = seed.chat('fake/m')
  idle.append('note', 'idle')
  const interrupted = interruptedChats(seed, 110, 1024)
  await stop(seed)
  expireLeases()
  using reads = spyOn(JSON, 'parse')
  const next = await start(interrupted.map(() => [said('done')]))
  const middle = await new Promise<number>(resolve => setTimeout(() => {
    const finished = interrupted.filter(({ turn }) => next.turns.get(turn)?.ended !== undefined).length
    expect(next.sessions.require(idle.id).page().entries.at(-1)?.data).toBe('idle')
    resolve(finished)
  }, 0))
  expect(middle).toBeLessThan(interrupted.length)
  const ended = await Promise.all(interrupted.map(({ turn }) => next.turns.wait(turn, 'end')))
  for (const info of ended) {
    expect(info).toMatchObject({ status: 'completed', step: 1 })
    const chat = next.sessions.require(info.session)
    expect(chat.messages().slice(2)).toEqual([
      { role: 'user', content: [{ type: 'tool_result', callId: info.id, content: [said(info.id)] }] },
      { role: 'assistant', content: [said('done')] },
    ])
  }
  expect(reads.mock.calls.some(([text]) => text.startsWith('{"deadBranch":'))).toBe(false)
  await stop(next)
  const again = await start()
  for (const { turn } of interrupted) expect(again.turns.get(turn)).toMatchObject({ status: 'completed', step: 1 })
}, 60_000)

function interrupted(sand: Sand, id: string, tool?: string) {
  const chat = sand.chat('fake/m')
  const prompt = chat.append('message', { role: 'user', content: [said('go')] }, { turn: id })
  if (tool) chat.append('message', { role: 'assistant', content: [{ type: 'tool_call', name: tool, id, input: {} }] }, { turn: id })
  createTurnStore(sand.app.get(ledger)!.db).open({
    id, session: chat.id, prompt: prompt.id, started: Date.now(), holder: 'former', lease: Date.now() + 60_000,
    origin: 'user', selection: { model: 'fake/m', source: 'fake', speed: 'normal' },
  })
  return chat
}

test('recovery answers a duplicated pending read in saved history only once', async () => {
  const sand = await start([[said('Done.')]])
  const chat = interrupted(sand, 'old')
  const call = { type: 'tool_call', id: 'one', name: 'look', input: {} } as const
  chat.append('message', { role: 'assistant', content: [call, call] }, { turn: 'old' })
  let reads = 0
  sand.app.get(tools)!.register({ name: 'look', description: 'look', input: z.object({}), effect: 'read', run: () => String(++reads) })
  expireLeases()
  sand.app.emit(runtimeRelease, [chat.id])
  await sand.turns.wait('old', 'end')
  expect(reads).toBe(1)
  expect(chat.messages().slice(2)).toEqual([
    { role: 'user', content: [{ type: 'tool_result', callId: 'one', content: [said('1')] }] },
    { role: 'assistant', content: [said('Done.')] },
  ])
})

test('conflicting saved calls stop recovery before a read can answer for a write', async () => {
  const sand = await start([[said('Done.')]])
  const chat = interrupted(sand, 'old')
  const call = { type: 'tool_call', id: 'one', name: 'look', input: {} } as const
  chat.append('message', { role: 'assistant', content: [call, { ...call, name: 'save' }] }, { turn: 'old' })
  let reads = 0
  sand.app.get(tools)!.register({ name: 'look', description: 'look', input: z.object({}), effect: 'read', run: () => String(++reads) })
  expireLeases()
  sand.app.emit(runtimeRelease, [chat.id])
  const turn = await sand.turns.wait('old', 'end')
  expect(reads).toBe(0)
  expect(turn.status).toBe('lost')
})

test('four resumed parents waiting on a child do not block its recovery', async () => {
  const sand = await start(Array.from({ length: 5 }, () => [said('done')]))
  const parents = ['one', 'two', 'three', 'four']
  const waiting = Promise.withResolvers<void>()
  let count = 0
  sand.app.get(tools)!.register({
    name: 'wait_child', description: 'wait for the child', input: z.object({}), effect: 'read',
    async run(_, { signal }) {
      if (++count === parents.length) waiting.resolve()
      return (await sand.turns.wait('child', 'end', signal)).status
    },
  })
  const chats = parents.map(id => interrupted(sand, id, 'wait_child'))
  interrupted(sand, 'child')
  sand.app.get(ledger)!.db.run("update turns set lease = 0 where id != 'child'")
  sand.app.emit(runtimeRelease, chats.map(chat => chat.id))
  await waiting.promise
  sand.app.get(ledger)!.db.run("update turns set lease = 0 where id = 'child'")
  sand.app.emit(runtimeRelease, [])
  const ended = await Promise.all([...parents, 'child'].map(id => sand.turns.wait(id, 'end')))
  expect(ended.map(turn => turn.status)).toEqual(Array(5).fill('completed'))
  for (const chat of chats) expect(chat.messages()[2]?.content[0]).toMatchObject({ type: 'tool_result', content: [said('completed')] })
}, 15_000)

test('interactive recovery settles a lost turn even while all provider preparation slots are full', async () => {
  const sand = await start(Array.from({ length: 6 }, () => [said('done')]))
  const pending = ['one', 'two', 'three', 'four', 'five']
  const chats = pending.map(id => interrupted(sand, id))
  const target = interrupted(sand, 'old')
  const full = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let preparing = 0
  sand.app.on(stepPrepare, async (_, __, turn) => {
    if (pending.includes(turn.id)) {
      if (++preparing === 4) full.resolve()
      await release.promise
      preparing--
    }
    return undefined
  })
  const { db } = sand.app.get(ledger)!
  db.run("update turns set lease = 0 where id != 'old'")
  sand.app.emit(runtimeRelease, chats.map(chat => chat.id))
  try {
    await full.promise
    db.run("update turns set lease = 0, recoveries = 3 where id = 'old'")
    const sent = await sand.turns.send(target, { prompt: 'new request', clientRequestId: 'new' })
    expect(sent.disposition).toBe('started')
    expect(sand.turns.get('old')?.status).toBe('lost')
    expect((await sand.turns.follow(target, sent))?.status).toBe('completed')
    expect(preparing).toBe(4)
  } finally {
    release.resolve()
  }
  await Promise.all(pending.map(id => sand.turns.wait(id, 'end')))
}, 15_000)

test('a send settles an exhausted turn first and keeps a late result exactly once', async () => {
  const sand = await start([[said('new reply')]])
  const chat = interrupted(sand, 'old', 'write')
  expireLeases(', recoveries = 3')
  const path = chat.path
  const result = { type: 'tool_result' as const, callId: 'old', content: [said('saved')] }
  const read = spyOn(chat, 'path').mockImplementationOnce((turn, through) => {
    const snapshot = path(turn, through)
    chat.append('message', { role: 'user', content: [result] }, { turn: 'old' })
    return snapshot
  })
  const sent = await sand.turns.send(chat, { prompt: 'next', clientRequestId: 'next' })
  read.mockRestore()
  expect(sent.disposition).toBe('started')
  expect(sand.turns.get('old')?.status).toBe('lost')
  await sand.turns.follow(chat, sent)
  expect(chat.messages().flatMap(message => message.content.filter(block => block.type === 'tool_result'))).toEqual([result])
}, 15_000)

const blockingGate = (sand: Sand) => {
  const opened = Promise.withResolvers<void>()
  sand.tool('gate', () => {
    opened.resolve()
    return new Promise(() => {})
  })
  return opened.promise
}

interface Died {
  chat: string
  turn: string
}

const killDuring = async (replies: Source['replies'], after: 'gate' | 'look' | 'text'): Promise<Died> => {
  const child = Bun.spawn([Bun.argv[0]!, join(import.meta.dir, 'dying.ts'), home, JSON.stringify({ replies, after })], { stdout: 'pipe' })
  const line = await new Response(child.stdout).body!.getReader().read()
  const died = JSON.parse(new TextDecoder().decode(line.value)) as Died
  child.kill()
  await child.exited
  return died
}

const restart = async ({ chat, turn }: Died, replies: Source['replies']) => {
  const next = await start(replies)
  next.tool('echo', ({ word }) => String(word))
  next.app.get(tools)!.register({ name: 'look', description: 'look', input: z.object({}), effect: 'read', run: () => 'seen' })
  expireLeases()
  return { next, chat: next.sessions.require(chat), ended: await next.turns.wait(turn, 'end') }
}

test('a turn whose process died mid tool call carries on: kept results stay, and a call that may have acted is reported with its last output', async () => {
  const died = await killDuring([[{ type: 'call', name: 'echo', input: { word: 'pong' } }, { type: 'call', name: 'gate' }]], 'gate')
  const { chat, ended } = await restart(died, [[said('Carried on.')]])

  expect(ended).toMatchObject({ status: 'completed' })
  expect(chat.messages().slice(2)).toEqual([
    { role: 'user', content: [{ type: 'tool_result', callId: 'fake-1', content: [said('pong')] }] },
    { role: 'user', content: [{ type: 'tool_result', callId: 'fake-2', content: [said(`${unrecorded}\n\nIts last output:\nhalfway`)], isError: true }] },
    { role: 'assistant', content: [said('Carried on.')] },
  ])
}, 15_000)

test('a provider replay after restart cannot repeat a write interrupted before its result', async () => {
  const call = { type: 'call', name: 'gate', id: 'write' } as const
  const died = await killDuring([[call]], 'gate')
  const next = await start([[call], [said('Done.')]])
  let writes = 0
  next.tool('gate', () => String(++writes))
  expireLeases()
  const ended = await next.turns.wait(died.turn, 'end')
  expect(writes).toBe(0)
  expect(ended).toMatchObject({ status: 'failed', error: expect.stringContaining('call ID') })
  const chat = next.sessions.require(died.chat)
  expect(chat.messages().flatMap(message => message.content.filter(block => block.type === 'tool_result'))).toEqual([
    expect.objectContaining({ callId: 'write', isError: true }),
  ])
}, 15_000)

test('a call that only reads runs again after its process died', async () => {
  const died = await killDuring([[{ type: 'call', name: 'look', input: {} }]], 'look')
  const { chat, ended } = await restart(died, [[said('Done.')]])

  expect(ended).toMatchObject({ status: 'completed' })
  expect(chat.messages().slice(2)).toEqual([
    { role: 'user', content: [{ type: 'tool_result', callId: 'fake-1', content: [said('seen')] }] },
    { role: 'assistant', content: [said('Done.')] },
  ])
}, 15_000)

test('a model reply cut off when its process died is asked for again', async () => {
  const died = await killDuring([[said('Half a thought'), { type: 'hold' }]], 'text')
  const { chat, ended } = await restart(died, [[said('Whole thought.')]])

  expect(ended).toMatchObject({ status: 'completed' })
  expect(chat.messages()).toEqual([
    { role: 'user', content: [said('go')] },
    { role: 'assistant', content: [said('Whole thought.')] },
  ])
}, 15_000)

test('what was sent while a turn was down is steered into it when it carries on', async () => {
  const died = await killDuring([[{ type: 'call', name: 'gate' }]], 'gate')
  const witness = await start()
  const down = witness.sessions.require(died.chat)
  await witness.turns.send(down, { prompt: 'and then this', clientRequestId: 'steer' })
  await stop(witness)

  const { next, chat, ended } = await restart(died, [[said('Steered.')]])

  expect(ended).toMatchObject({ status: 'completed' })
  expect(next.turns.list(chat)).toHaveLength(1)
  expect(chat.messages().slice(3)).toEqual([
    { role: 'user', content: [said('and then this')] },
    { role: 'assistant', content: [said('Steered.')] },
  ])
}, 15_000)

test('a turn that keeps dying is lost, keeping what the model had said', async () => {
  const { chat, turn } = await killDuring([[said('Half a thought'), { type: 'hold' }]], 'text')
  expireLeases(', recoveries = 3')
  const next = await start()
  const recovered = next.sessions.require(chat)

  expect(next.turns.get(turn)).toMatchObject({ status: 'lost', stopReason: 'lost' })
  expect(recovered.messages().at(-1)).toEqual({ role: 'assistant', content: [said('Half a thought')] })
  expect(recovered.latest('turn-ending')?.data).toEqual({ stopReason: 'lost' })
}, 15_000)

test('a turn running in another process is left alone, blocks a second runner and stops when interrupted from there', async () => {
  const first = await start([[{ type: 'call', name: 'gate' }]])
  const opened = blockingGate(first)
  const chat = first.chat('fake/m')
  const turn = first.turns.run(chat, 'go')
  await opened

  const second = await start()
  const same = second.sessions.require(chat.id)
  expect(second.turns.current(same)).toMatchObject({ status: 'running' })
  await expect(second.turns.run(same, 'again')).rejects.toThrow('A turn is already running in this conversation')

  expect(second.turns.interrupt(same)).toBe(true)
  expect(await turn).toMatchObject({ stopReason: 'interrupted' })
  expect(second.turns.current(same)).toBeUndefined()
}, 10_000)
