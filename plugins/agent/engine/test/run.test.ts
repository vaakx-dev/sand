import { llmEvent, type UsageRecord } from '@sand/accounts/contract'
import { startSand, type Sand } from '@sand/harness'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string) => ({ type: 'text', text }) as const

test('a turn runs the tools the model calls and answers with their results', async () => {
  sand = await startSand([
    {
      id: 'fake',
      models: ['m'],
      replies: [[said('Let me '), said('look.'), { type: 'call', name: 'echo', input: { word: 'pong' } }], [said('It said pong.')]],
    },
  ])
  sand.tool('echo', ({ word }) => String(word))
  const chat = sand.chat('fake/m')

  const result = await sand.turns.run(chat, 'ping')

  expect(result).toMatchObject({ stopReason: 'end_turn', text: 'It said pong.' })
  expect(chat.messages()).toEqual([
    { role: 'user', content: [said('ping')] },
    { role: 'assistant', content: [said('Let me look.'), { type: 'tool_call', id: 'fake-1', name: 'echo', input: { word: 'pong' } }] },
    { role: 'user', content: [{ type: 'tool_result', callId: 'fake-1', content: [said('pong')] }] },
    { role: 'assistant', content: [said('It said pong.')] },
  ])
})

test('a repeated call in one reply has one effect and one answer per distinct ID', async () => {
  const call = { type: 'call', id: 'one', name: 'increment' } as const
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[call, call, { ...call, id: 'two' }], [said('Done.')]] }])
  let count = 0
  sand.tool('increment', () => String(++count))
  const chat = sand.chat('fake/m')
  await sand.turns.run(chat, 'go')
  expect(count).toBe(2)
  expect(sand.native('fake').filter(event => event.type === 'answer')).toEqual([
    { type: 'answer', id: 'one', text: '1' },
    { type: 'answer', id: 'two', text: '2' },
  ])
})

test('conflicting instructions for one call ID fail before either can act', async () => {
  const call = { type: 'call', id: 'one', name: 'add' } as const
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ ...call, input: { amount: 2 } }, { ...call, input: { amount: 3 } }]] }])
  let balance = 0
  sand.tool('add', ({ amount }) => String(balance += Number(amount)))
  await expect(sand.turns.run(sand.chat('fake/m'), 'go')).rejects.toThrow('call ID')
  expect(balance).toBe(0)
})

test('an interrupt stops the turn and keeps what the model said so far', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[said('Thinking it over'), { type: 'hold' }]] }])
  const chat = sand.chat('fake/m')
  const spoke = new Promise<void>(resolve => sand.app.on(llmEvent, event => void (event.type === 'text' && resolve())))

  const running = sand.turns.run(chat, 'go')
  await spoke
  expect(sand.turns.interrupt(chat)).toBe(true)

  expect(await running).toMatchObject({ stopReason: 'interrupted' })
  expect(sand.turns.current(chat)).toBeUndefined()
  expect(chat.messages().at(-1)).toEqual({ role: 'assistant', content: [said('Thinking it over')] })
  expect(chat.latest('turn-ending')?.data).toEqual({ stopReason: 'interrupted' })
})

test('a model error fails the turn and records why', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[said('Half'), { type: 'error', message: 'overloaded' }]] }])
  const chat = sand.chat('fake/m')

  await expect(sand.turns.run(chat, 'go')).rejects.toThrow('overloaded')

  expect(chat.messages().at(-1)).toEqual({ role: 'assistant', content: [said('Half')] })
  expect(chat.latest('turn-ending')?.data).toEqual({ stopReason: 'error', error: 'overloaded' })
})

test('a refusal fails the turn and says the model declined', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ type: 'stop', reason: 'refusal' }]] }])
  const chat = sand.chat('fake/m')

  const result = await sand.turns.run(chat, 'go')

  const declined = 'The model declined to continue'
  expect(result).toMatchObject({ stopReason: 'refusal', error: declined })
  expect(chat.latest('turn-ending')?.data).toEqual({ stopReason: 'refusal', error: declined })
  expect(sand.turns.list(chat).at(-1)).toMatchObject({ status: 'failed', stopReason: 'refusal', error: declined })
})

test('each tool result is stored as soon as its call finishes, and an interrupt answers the call still running', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ type: 'call', name: 'echo', input: { word: 'pong' } }, { type: 'call', name: 'gate' }]] }])
  const gateOpened = Promise.withResolvers<void>()
  sand.tool('echo', ({ word }) => String(word))
  sand.tool('gate', () => {
    gateOpened.resolve()
    return new Promise(() => {})
  })
  const chat = sand.chat('fake/m')

  const running = sand.turns.run(chat, 'go')
  await gateOpened.promise
  const turn = sand.turns.current(chat)!
  const echoed = { role: 'user', content: [{ type: 'tool_result', callId: 'fake-1', content: [said('pong')] }] }
  expect(chat.path().at(-1)).toMatchObject({ turn: turn.id, data: echoed })

  sand.turns.interrupt(chat)

  expect(await running).toMatchObject({ stopReason: 'interrupted' })
  expect(chat.messages().slice(2)).toMatchObject([echoed, { role: 'user', content: [{ type: 'tool_result', callId: 'fake-2', isError: true }] }])
  expect(sand.turns.get(turn.id)).toMatchObject({ status: 'interrupted', stopReason: 'interrupted' })
})

test('each step records its own usage, and the turn adds them up', async () => {
  sand = await startSand([
    {
      id: 'fake',
      models: ['m'],
      replies: [
        [{ type: 'usage', input: 100, output: 10 }, { type: 'call', name: 'echo', input: { word: 'a' } }],
        [{ type: 'usage', input: 150, output: 20 }, said('Done.')],
      ],
    },
  ])
  sand.tool('echo', ({ word }) => String(word))
  const chat = sand.chat('fake/m')

  const result = await sand.turns.run(chat, 'go')

  const steps = chat.path().filter(entry => entry.type === 'usage')
  expect(steps.map(entry => (entry.data as UsageRecord).usage)).toEqual([
    { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 },
    { input: 150, output: 20, cacheRead: 0, cacheWrite: 0 },
  ])
  const total = { input: 250, output: 30, cacheRead: 0, cacheWrite: 0 }
  expect(result.usage).toEqual(total)
  expect(sand.turns.get(steps[0]!.turn!)).toMatchObject({ status: 'completed', step: 2, usage: total })
  expect(steps[1]!.turn).toBe(steps[0]!.turn)
})

test('a chat with no model chosen runs on the first model offered', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[said('Hi.')]] }])
  const chat = sand.sessions.thread(sand.home)

  expect(await sand.turns.run(chat, 'go')).toMatchObject({ stopReason: 'end_turn', text: 'Hi.' })
})

test('a chat with no model to use asks for one before it starts a turn', async () => {
  sand = await startSand([])
  const chat = sand.sessions.thread(sand.home)

  await expect(sand.turns.run(chat, 'go')).rejects.toThrow('Pick a model')
  expect(chat.entries()).toEqual([])
})
