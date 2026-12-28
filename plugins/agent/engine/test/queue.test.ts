import type { Session } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import type { Source } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string) => ({ type: 'text', text }) as const

interface Sent {
  role: string
  content: string | { type: string; text?: string }[]
}

const start = async (replies: Source['replies']) => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic' }])
  const opened = Promise.withResolvers<void>()
  const released = Promise.withResolvers<string>()
  sand.tool('gate', () => {
    opened.resolve()
    return released.promise
  })
  return { chat: sand.chat('fake/m'), opened: opened.promise, release: () => released.resolve('open') }
}

const idle = async (chat: Session) => {
  while (sand.turns.current(chat) || sand.turns.pending(chat).some(item => !item.held)) await Bun.sleep(10)
}

const turnTexts = (chat: Session) => {
  const turns = new Map<string, string[]>()
  for (const entry of chat.path()) {
    const message = entry.data as { role?: string; content?: { type: string; text?: string }[] }
    if (entry.type !== 'message' || message.role !== 'user' || !entry.turn) continue
    const texts = message.content!.flatMap(block => (block.type === 'text' && block.text ? [block.text] : []))
    turns.set(entry.turn, [...(turns.get(entry.turn) ?? []), ...texts])
  }
  return [...turns.values()]
}

test('queued jobs stay individually withdrawable and only adjacent non-fresh jobs share a turn', async () => {
  const { chat, opened, release } = await start([[{ type: 'call', name: 'gate' }], ...Array.from({ length: 8 }, () => [said('Done.')])])
  await sand.turns.send(chat, { prompt: 'go', clientRequestId: 'go' })
  await opened
  const send = (prompt: string, origin: 'job' | 'user' = 'job', fresh = false) =>
    sand.turns.send(chat, { prompt, origin, priority: 'ask', fresh, clientRequestId: prompt })
  const first = await send('one')
  const dropped = await send('drop')
  const second = await send('two')
  await send('question', 'user')
  await send('three')
  await send('new', 'job', true)
  await send('four')
  await send('five')
  expect(sand.turns.pending(chat)).toHaveLength(8)
  if (dropped.disposition !== 'queued') throw new Error('Expected queued job')
  expect(sand.turns.withdraw(chat, dropped.pending)).toBe(true)
  release()
  await idle(chat)
  expect(turnTexts(chat)).toEqual([['go'], ['one', 'two'], ['question'], ['three'], ['new'], ['four', 'five']])
  const started = await sand.turns.follow(chat, first)
  expect(started).toBeDefined()
  expect(await sand.turns.follow(chat, second)).toEqual(started)
})

const sentTexts = (body: string) =>
  (JSON.parse(body) as { messages: Sent[] }).messages.flatMap(({ content }) =>
    typeof content === 'string' ? [content] : content.flatMap(block => (block.type === 'text' && block.text ? [block.text] : [])),
  )

test('background sends wait for the running turn and start by priority, watch wakes merge into one, and a fresh one leaves earlier messages out', async () => {
  const { chat, opened, release } = await start([[{ type: 'call', name: 'gate' }], [said('Took it.')], [said('Lead.')], [said('Ask.')], [said('Watched.')], [said('Routine.')]])
  await sand.turns.send(chat, { prompt: 'go', clientRequestId: 'go' })
  await opened

  const sent = [
    await sand.turns.send(chat, { prompt: 'routine due', origin: 'routine', priority: 'routine', clientRequestId: 'routine' }),
    await sand.turns.send(chat, { prompt: 'watch one', origin: 'wake', priority: 'watch', fresh: true, clientRequestId: 'watch-1' }),
    await sand.turns.send(chat, { prompt: 'sibling asks', origin: 'bot', priority: 'ask', clientRequestId: 'ask' }),
    await sand.turns.send(chat, { prompt: 'watch two', origin: 'wake', priority: 'watch', fresh: true, clientRequestId: 'watch-2' }),
    await sand.turns.send(chat, { prompt: 'lead says', origin: 'bot', priority: 'lead', clientRequestId: 'lead' }),
  ]
  expect(sent.map(result => result.disposition)).toEqual(['queued', 'queued', 'queued', 'queued', 'queued'])
  const [, first, , second] = sent
  if (first?.disposition !== 'queued' || second?.disposition !== 'queued') throw new Error('Expected queued watches')
  expect(first.pending).not.toBe(second.pending)
  expect(await sand.turns.send(chat, { prompt: 'also this', clientRequestId: 'user' })).toMatchObject({ disposition: 'steered' })

  const pending = sand.turns.pending(chat).map(item => item.clientRequestId)
  expect(pending.sort()).toEqual(['ask', 'lead', 'routine', 'user', 'watch-1', 'watch-2'])

  release()
  await idle(chat)

  expect(chat.path().flatMap(entry => entry.clientRequestId ?? [])).toEqual(['go', 'user', 'lead', 'ask', 'watch-1', 'routine'])

  expect(turnTexts(chat)).toEqual([['go', 'also this'], ['lead says'], ['sibling asks'], ['watch one', 'watch two'], ['routine due']])
  const turn = await sand.turns.follow(chat, first)
  expect(turn?.status).toBe('completed')
  expect(await sand.turns.follow(chat, second)).toEqual(turn)
  const [watched, routine] = sand.requests('fake').slice(4).map(sentTexts)
  expect(watched).toEqual(expect.arrayContaining(['watch one', 'watch two']))
  expect(watched).not.toContain('go')
  expect(watched).not.toContain('lead says')
  expect(routine).toEqual(expect.arrayContaining(['watch one', 'Watched.', 'routine due']))
  expect(routine).not.toContain('go')
})
