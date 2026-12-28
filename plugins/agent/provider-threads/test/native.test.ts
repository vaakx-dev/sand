import { llm, llmEvent } from '@sand/accounts/contract'
import { type Session } from '@sand/chats/contract'
import { ledger } from '@sand/ledger/contract'
import { startSand, type Sand } from '@sand/harness'
import { modelSettings } from '@sand/model/contract'
import type { Source } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { evict } from 'drydock'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { briefTools } from '../src/contract'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string) => ({ type: 'text', text }) as const

const app = (replies: Source['replies'], more: Partial<Source> = {}): Source => ({ id: 'n', models: ['m'], replies, ...more })

const handoff = /^Earlier messages of this chat, [^]*\n(two|three)$/

const query = <T>(sql: string) => sand.app.get(ledger)!.db.query<T, []>(sql).all()

const generations = () =>
  query<{ generation: number; status: string }>("select generation, status from provider_threads where source = 'n' order by created").map(
    ({ generation, status }) => `${generation}:${status}`,
  )

const lastDelivery = () => query<{ delivery: string }>('select delivery from handoffs order by at desc, rowid desc').at(0)?.delivery

const threadOf = (chat: Session) => sand.turns.get(chat.path().at(-1)!.turn!)!.providerThread!

const kinds = () => sand.native('n').map(call => call.type)

const sent = () => sand.native('n').flatMap(call => (call.type === 'send' ? [call.text] : []))

test('a fixed tool set changed after an accounts reload starts a fresh thread with the conversation intact', async () => {
  await import('../src/prepare')
  evict(dirname(dirname(require.resolve('@sand/accounts/contract'))))
  sand = await startSand([app([[said('n1')], [said('n2')]], { toolLoading: 'fixed' })])
  const chat = sand.chat('n/m')

  await sand.turns.run(chat, 'one')
  sand.tool('echo', ({ word }) => String(word))
  const result = await sand.turns.run(chat, 'two')

  expect(result).toMatchObject({ stopReason: 'end_turn', text: 'n2' })
  expect(kinds()).toEqual(['open', 'send', 'close', 'open', 'send'])
  expect(sent()[1]).toMatch(handoff)
  expect(sent()[1]).toContain('\nn1')
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

test('changing a fixed tool description carries the prior prompt and tool result into a working fresh session', async () => {
  const prompt = `Use the violet sample. ${'a'.repeat(30_000)} Keep the blue control.`
  const output = 'violet'.repeat(800)
  const call = (id: string, word: string) => ({ type: 'call', name: 'echo', id, input: { word } }) as const
  const replies: Source['replies'] = [[call('c1', output)], [said('measured'), { type: 'context', window: 200_000 }], [call('c2', 'blue')], [said('compared')], [said('done')]]
  sand = await startSand([app(replies, { toolLoading: 'fixed', inject: ['ok'] })])
  sand.tool('echo', ({ word }) => String(word))
  const chat = sand.chat('n/m')
  await sand.turns.run(chat, prompt)
  sand.llm.release!(threadOf(chat))
  sand.app.on(briefTools, tools => tools.map(tool => tool.name === 'echo' ? { ...tool, description: 'Repeat the sample name' } : tool))
  await sand.turns.run(chat, 'compare')
  await sand.turns.run(chat, 'finish')

  expect(kinds()).toEqual(['open', 'send', 'answer', 'close', 'open', 'inject', 'send', 'answer', 'send'])
  const history = sand.native('n').find(call => call.type === 'inject')!.text
  expect(history).toContain(prompt)
  expect(history).toContain(`\n${output}\n`)
  expect(history).toContain('measured')
  expect(sent()).toEqual([prompt, 'compare', 'finish'])
  expect(sand.native('n')[7]).toMatchObject({ type: 'answer', id: 'c2', text: 'blue' })
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

test('editing bot rules reopens the native session once and resumes without replaying history', async () => {
  sand = await startSand([app([[said('n1')], [said('n2')], [said('n3')]])], { plugins: ['core/agents'] })
  const bot = sand.agent({ role: 'bot', name: 'Guide', cwd: sand.home, model: 'n/m' })
  const chat = sand.sessions.require(bot.id)
  await sand.turns.run(chat, 'one')
  await Bun.write(join(sand.home, 'BOTS.md'), 'Report the result first.')
  await sand.turns.run(chat, 'two')
  await sand.turns.run(chat, 'three')

  expect(kinds()).toEqual(['open', 'send', 'close', 'open', 'send', 'send'])
  expect(sand.native('n')[3]).toMatchObject({ resume: 'n-thread-1' })
  expect(sent()).toEqual(['one', 'two', 'three'])
  expect(generations()).toEqual(['1:idle'])
})

test('a released native thread is reopened by its native id and sent only what is new', async () => {
  sand = await startSand([app([[{ type: 'call', id: 'c1', name: 'echo', input: { word: 'x' } }], [said('n1')], [said('n2')]])])
  sand.tool('echo', ({ word }) => String(word))
  const chat = sand.chat('n/m')

  await sand.turns.run(chat, 'one')
  sand.app.get(llm)!.release!(threadOf(chat))
  await sand.turns.run(chat, 'two')

  expect(sand.native('n')).toEqual([
    { type: 'open', cwd: sand.home },
    { type: 'send', text: 'one' },
    { type: 'answer', id: 'c1', text: 'x' },
    { type: 'close' },
    { type: 'open', cwd: sand.home, resume: 'n-thread-1' },
    { type: 'send', text: 'two' },
  ])
  expect(generations()).toEqual(['1:idle'])
})

test('a source that cannot resume starts a new generation with a full handoff once its process is gone', async () => {
  sand = await startSand([app([[said('n1')], [said('n2')]], { resume: false })])
  const chat = sand.chat('n/m')

  await sand.turns.run(chat, 'one')
  sand.app.get(llm)!.release!(threadOf(chat))
  await sand.turns.run(chat, 'two')

  expect(kinds()).toEqual(['open', 'send', 'close', 'open', 'send'])
  expect(sent()[1]).toMatch(handoff)
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

test('a native process that dies mid-step loses only that generation, and the step is retried with a full handoff', async () => {
  sand = await startSand([app([[said('n1')], [{ type: 'crash' }], [said('n2')]])])
  const chat = sand.chat('n/m')

  await sand.turns.run(chat, 'one')
  const result = await sand.turns.run(chat, 'two')

  expect(result).toMatchObject({ stopReason: 'end_turn', text: 'n2' })
  expect(kinds()).toEqual(['open', 'send', 'send', 'close', 'open', 'send'])
  expect(sent()[2]).toMatch(handoff)
  expect(sent()[2]).toContain('\nn1')
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

const oversized = { type: 'error', message: 'HTTP 400 invalid_request_error: [input[38].arguments] [string_above_max_length]' } as const

test('an oversized native rollout is retired and the interrupted step replays the handoff and current tool result', async () => {
  const content = '𝄞'.repeat(300_000)
  const call = { type: 'call', id: 'c1', name: 'write_note', input: { path: 'notes', content } } as const
  sand = await startSand([app([[said('prior reply')], [call], [oversized], [said('recovered')]])])
  sand.tool('write_note', input => input.content === content ? 'done' : 'wrong content')
  const chat = sand.chat('n/m')
  await sand.turns.run(chat, 'one')
  const result = await sand.turns.run(chat, 'two')

  expect(result).toMatchObject({ stopReason: 'end_turn', text: 'recovered' })
  expect(kinds()).toEqual(['open', 'send', 'send', 'answer', 'close', 'open', 'send'])
  expect(sent()[2]).toContain('prior reply')
  expect(sent()[2]).toContain('two')
  const replay = sent()[2]!.split('[You called write_note(')[1]!.split(') as call c1]')[0]!
  expect(JSON.parse(replay)).toMatchObject({ path: 'notes', _truncated: true })
  expect(Buffer.byteLength(replay)).toBeLessThan(1_048_576)
  expect(sent()[2]).toContain('[Result of call c1]\ndone')
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

test('an oversized stateless request is not retried as a lost native thread', async () => {
  sand = await startSand([{ id: 'a', api: 'anthropic', models: ['m'], replies: [[oversized], [said('unexpected')]] }])
  await expect(sand.turns.run(sand.chat('a/m'), 'one')).rejects.toThrow('string_above_max_length')
})

test('an unrelated native 400 is not retried', async () => {
  const message = 'HTTP 400 invalid_request_error: unsupported tool schema'
  sand = await startSand([app([[{ type: 'error', message }], [said('unexpected')]])])
  await expect(sand.turns.run(sand.chat('n/m'), 'one')).rejects.toThrow(message)
  expect(sent()).toEqual(['one'])
})

test('a second oversized native rollout is retired without a third attempt', async () => {
  const failure = { type: 'error', message: "Invalid 'input[2].content[0].text': string too long" } as const
  sand = await startSand([app([[failure], [oversized], [said('unexpected')]])])
  await expect(sand.turns.run(sand.chat('n/m'), 'one')).rejects.toThrow('string_above_max_length')
  expect(kinds()).toEqual(['open', 'send', 'close', 'open', 'send', 'close'])
  expect(generations()).toEqual(['1:retired', '2:retired'])
})

test.each([
  ['injected before the prompt', ['ok'], ['open', 'inject', 'send'], 'injected'],
  ['sent inline when the app has no inject method', ['missing'], ['open', 'send'], 'inline'],
  ['retried on a new generation when injecting fails', ['error', 'ok'], ['open', 'close', 'open', 'inject', 'send'], 'injected'],
] as const)('a handoff to a native thread is %s', async (_, inject, expected, delivery) => {
  sand = await startSand([{ id: 'a', api: 'anthropic', models: ['m'], replies: [[said('a1')]] }, app([[said('n1')]], { inject: [...inject] })])
  const chat = sand.chat('a/m')

  await sand.turns.run(chat, 'one')
  sand.app.get(modelSettings)!.change(chat, { model: 'n/m' })
  await sand.turns.run(chat, 'two')

  expect(kinds()).toEqual([...expected])
  const injected = sand.native('n').find(call => call.type === 'inject')
  if (injected) expect(sent()).toEqual(['two'])
  else expect(sent()[0]).toMatch(handoff)
  expect(lastDelivery()).toBe(delivery)
})

test('a native thread whose step failed is uncertain, so the next turn starts a new generation', async () => {
  sand = await startSand([app([[said('n1')], [{ type: 'error', message: 'overloaded' }], [said('n3')]])])
  const chat = sand.chat('n/m')

  await sand.turns.run(chat, 'one')
  await expect(sand.turns.run(chat, 'two')).rejects.toThrow('overloaded')
  await sand.turns.run(chat, 'three')

  expect(kinds()).toEqual(['open', 'send', 'send', 'close', 'open', 'send'])
  expect(sent()[2]).toMatch(handoff)
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

test('a native thread that sand compacts is replaced by a new session that gets the summary, not the turns it summarized', async () => {
  const [summarized, recent] = ['x', 'y'].map(letter => letter.repeat(100_000))
  sand = await startSand([app([[said('n1')], [said('n2'), { type: 'usage', input: 10_000_000 }, { type: 'context', window: 200_000 }], [said('the summary')], [said('n3')], [said('n4')]])])
  const chat = sand.chat('n/m')

  for (const prompt of [summarized!, recent!, 'three', 'four']) await sand.turns.run(chat, prompt)

  expect(chat.latest('compaction')?.data).toMatchObject({ reason: 'threshold' })
  expect(sand.native('n').filter(call => call.type === 'open').at(-1)).toEqual({ type: 'open', cwd: sand.home })
  const [seeded, next] = sent().slice(-2)
  expect(seeded).toContain('Summary of the earlier conversation:\n\nthe summary')
  expect(seeded).not.toContain(summarized)
  expect(seeded).toEndWith('three')
  expect(next).toBe('four')
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

test('a native thread compacted in the middle of a turn hands the rest of the turn to a new session that gets the summary and the tool result', async () => {
  const [summarized, recent] = ['x', 'y'].map(letter => letter.repeat(100_000))
  const past = [{ type: 'call', id: 'c1', name: 'echo', input: { word: 'w' } }, { type: 'usage', input: 10_000_000 }, { type: 'context', window: 200_000 }] as const
  sand = await startSand([app([[said('n1')], [said('n2')], [...past], [said('the summary')], [said('n3')]])])
  sand.tool('echo', ({ word }) => String(word))
  const chat = sand.chat('n/m')

  await sand.turns.run(chat, summarized!)
  await sand.turns.run(chat, recent!)
  const result = await sand.turns.run(chat, 'three')

  expect(result).toMatchObject({ text: 'n3', steps: 2 })
  expect(sand.native('n').slice(-3, -1)).toEqual([{ type: 'close' }, { type: 'open', cwd: sand.home }])
  const seeded = sent().at(-1)
  expect(seeded).toContain('Summary of the earlier conversation:\n\nthe summary')
  expect(seeded).not.toContain(summarized)
  expect(seeded).toEndWith('three\n[You called echo({"word":"w"}) as call c1]\n[Result of call c1]\nw')
  expect(kinds()).not.toContain('answer')
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

test('a chat moved to another folder starts a native thread there with a full handoff', async () => {
  sand = await startSand([app([[said('n1')], [said('n2')]])])
  const chat = sand.chat('n/m')
  const folder = mkdtempSync(join(tmpdir(), 'sand-moved-'))

  try {
    await sand.turns.run(chat, 'one')
    await sand.sessions.relocate(chat.id, { cwd: folder, project: null, note: 'Moved.' })
    await sand.turns.run(chat, 'two')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }

  expect(sand.native('n').filter(call => call.type === 'open')).toEqual([
    { type: 'open', cwd: sand.home },
    { type: 'open', cwd: folder },
  ])
  expect(sent()[1]).toMatch(handoff)
  expect(generations()).toEqual(['1:retired', '2:idle'])
})

test('an interrupt keeps the native session, and the next turn is delivered into it', async () => {
  sand = await startSand([app([[said('half'), { type: 'hold' }], [said('n2')]])])
  const chat = sand.chat('n/m')
  const spoke = new Promise<void>(resolve => sand.app.on(llmEvent, event => void (event.type === 'text' && resolve())))

  const running = sand.turns.run(chat, 'one')
  await spoke
  sand.turns.interrupt(chat)
  await running
  await sand.turns.run(chat, 'two')

  expect(sand.native('n')).toEqual([
    { type: 'open', cwd: sand.home },
    { type: 'send', text: 'one' },
    { type: 'interrupt' },
    { type: 'send', text: 'two' },
  ])
  expect(generations()).toEqual(['1:idle'])
})

test('a chat moved to another account of its plan gives that account the whole transcript, tool output included, without a handoff row', async () => {
  const output = 'x'.repeat(5_000)
  sand = await startSand(
    [
      { id: 'n', models: ['m'], replies: [[{ type: 'call', id: 'c1', name: 'echo', input: { word: output } }], [said('n1')], [{ type: 'limit', resetInMs: 60_000 }]] },
      { id: 'n-2', of: 'n', models: ['m'], replies: [[said('n2')]] },
    ],
    { plugins: ['agent/account-pool'] },
  )
  sand.tool('echo', ({ word }) => String(word))
  const chat = sand.chat('n/m')

  await sand.turns.run(chat, 'one')
  await sand.turns.run(chat, 'two').catch(() => undefined)
  await sand.turns.run(chat, 'three')

  const moved = sand.native('n-2').flatMap(call => (call.type === 'send' ? [call.text] : []))
  expect(moved).toHaveLength(1)
  expect(moved[0]).toContain(`\n${output}\n`)
  expect(moved[0]).toContain('\nn1\n')
  expect(moved[0]).toEndWith('three')
  expect(chat.entries().filter(entry => entry.type === 'handoff')).toEqual([])
  expect(query<{ source: string; status: string }>('select source, status from provider_threads order by created')).toEqual([
    { source: 'n', status: 'retired' },
    { source: 'n-2', status: 'idle' },
  ])
})
