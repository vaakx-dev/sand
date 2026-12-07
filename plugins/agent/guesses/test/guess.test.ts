import type { Wire } from '@sand/devices-contract'
import { startSand, type Sand } from '@sand/harness'
import type { Source } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { type Guess, guessChange, guessRead } from '../src/contract'
import { createGuesses } from '../src/web/guesses'

let sand: Sand | undefined

afterEach(() => {
  const running = sand
  sand = undefined
  return running?.stop()
})

const said = (text: string) => ({ type: 'text', text }) as const

const start = async (source: Source) => {
  sand = await startSand([source], { plugins: ['agent/guesses'] })
  return sand.chat(`${source.id}/m`)
}

const withoutCacheMarks = (messages: unknown) => JSON.parse(JSON.stringify(messages, (key, value) => (key === 'cache_control' ? undefined : value)))

test('guesses with the same request as the turn plus one question, and a new turn clears the guess', async () => {
  const chat = await start({ id: 'a', api: 'anthropic', models: ['m'], replies: [[said('Done.')], [said('"Now run the tests"')], [said('Ran them.')]] })
  const guessed = sand!.heard(guessChange)
  await sand!.turns.run(chat, 'fix the bug')
  expect(await guessed).toEqual([chat.id, { turn: expect.any(String), text: 'Now run the tests' }])

  const [turn, guess] = sand!.requests('a').map(body => JSON.parse(body))
  expect(guess.system).toEqual(turn.system)
  expect(guess.tools).toEqual(turn.tools)
  if (turn.tools?.length) expect(guess.tool_choice).toEqual({ type: 'none' })
  expect(withoutCacheMarks(guess.messages).slice(0, turn.messages.length)).toEqual(withoutCacheMarks(turn.messages))
  expect(guess.messages).toHaveLength(turn.messages.length + 2)

  const cleared = sand!.heard(guessChange)
  await sand!.turns.run(chat, 'run the tests')
  expect(await cleared).toEqual([chat.id, null])
  expect(await sand!.ask(guessRead, { session: chat.id })).toBeNull()
})

test("asks an app's own session beside the thread instead of sending into it", async () => {
  const chat = await start({ id: 'n', models: ['m'], replies: [[said('Done.')], [said('Ship it')]] })
  const guessed = sand!.heard(guessChange)
  await sand!.turns.run(chat, 'fix the bug')
  await guessed

  expect(await sand!.ask(guessRead, { session: chat.id })).toMatchObject({ text: 'Ship it' })
  const calls = sand!.native('n').map(call => call.type)
  expect(calls.filter(type => type === 'send')).toHaveLength(1)
  expect(calls).toContain('aside')
})

test('trims overlong aside replies instead of dropping them', async () => {
  const longSecondLine = 'extra detail '.repeat(40)
  const longSentence = `Run the unit tests now. ${'More context '.repeat(35)}`
  const longWordRun = 'continue '.repeat(50).trim()
  const chat = await start({
    id: 'long',
    api: 'anthropic',
    models: ['m'],
    replies: [
      [said('Done.')],
      [said(`Run the tests\n\n${longSecondLine}`)],
      [said('Next.')],
      [said(longSentence)],
      [said('Again.')],
      [said(longWordRun)],
    ],
  })

  const first = sand!.heard(guessChange)
  await sand!.turns.run(chat, 'step 1')
  expect(await first).toEqual([chat.id, { turn: expect.any(String), text: 'Run the tests' }])

  await sand!.turns.run(chat, 'step 2')
  expect(await sand!.heard(guessChange)).toEqual([chat.id, { turn: expect.any(String), text: 'Run the unit tests now.' }])

  await sand!.turns.run(chat, 'step 3')
  const [, capped] = await sand!.heard(guessChange)
  expect(capped?.text.length).toBeGreaterThan(200)
  expect(capped?.text.length).toBeLessThanOrEqual(300)
  expect(capped?.text.endsWith('continue')).toBe(true)
})

test('offers Continue locally when a turn stops at max_tokens without calling the model', async () => {
  const chat = await start({
    id: 'cut',
    api: 'anthropic',
    models: ['m'],
    replies: [[said('Half of the answer'), { type: 'stop', reason: 'max_tokens' }]],
  })
  const guessed = sand!.heard(guessChange)
  await sand!.turns.run(chat, 'write a long guide')
  expect(await guessed).toEqual([chat.id, { turn: expect.any(String), text: 'Continue' }])
  expect(sand!.requests('cut')).toHaveLength(1)
})

test('unified agent chats with project and bot roles generate guesses on end_turn and max_tokens', async () => {
  sand = await startSand(
    [
      {
        id: 'u',
        api: 'anthropic',
        models: ['m'],
        replies: [
          [said('Project reply.')],
          [said('Next for project')],
          [said('Bot reply.')],
          [said('Next for bot')],
          [said('Cut project'), { type: 'stop', reason: 'max_tokens' }],
          [said('Cut bot'), { type: 'stop', reason: 'max_tokens' }],
        ],
      },
    ],
    { plugins: ['core/agents', 'agent/guesses'] },
  )

  const project = sand.agent({ role: 'project', name: 'Project', model: 'u/m' })
  const bot = sand.agent({ role: 'bot', name: 'Bot', model: 'u/m' })
  const projectSession = sand.sessions.require(project.id)
  const botSession = sand.sessions.require(bot.id)
  expect(projectSession.kind).toBe('agent')
  expect(botSession.kind).toBe('agent')

  const projectGuess = sand.heard(guessChange)
  await sand.turns.run(projectSession, 'plan the release')
  expect(await projectGuess).toEqual([project.id, { turn: expect.any(String), text: 'Next for project' }])

  const botGuess = sand.heard(guessChange)
  await sand.turns.run(botSession, 'check status')
  expect(await botGuess).toEqual([bot.id, { turn: expect.any(String), text: 'Next for bot' }])

  await sand.turns.run(projectSession, 'write full changelog')
  expect(await sand.ask(guessRead, { session: project.id })).toEqual({ turn: expect.any(String), text: 'Continue' })

  await sand.turns.run(botSession, 'dump everything')
  expect(await sand.ask(guessRead, { session: bot.id })).toEqual({ turn: expect.any(String), text: 'Continue' })
  expect(sand.requests('u')).toHaveLength(6)
})

test('internal and sub agents skip guesses on both end_turn and max_tokens', async () => {
  sand = await startSand(
    [
      {
        id: 'bg',
        api: 'anthropic',
        models: ['m'],
        replies: [
          [said('Internal done.')],
          [said('Internal cut.'), { type: 'stop', reason: 'max_tokens' }],
          [said('Sub done.')],
          [said('Sub cut.'), { type: 'stop', reason: 'max_tokens' }],
        ],
      },
    ],
    { plugins: ['core/agents', 'agent/guesses'] },
  )

  const project = sand.agent({ role: 'project', name: 'Project', model: 'bg/m' })
  const internal = sand.agent({ role: 'internal', parent: project.id, name: 'Worker', model: 'bg/m' })
  const sub = sand.agent({ role: 'sub', parent: internal.id, name: 'Helper', model: 'bg/m' })
  const internalSession = sand.sessions.require(internal.id)
  const subSession = sand.sessions.require(sub.id)

  await sand.turns.run(internalSession, 'run task 1')
  await sand.turns.run(internalSession, 'run task 2')
  await sand.turns.run(subSession, 'run subtask 1')
  await sand.turns.run(subSession, 'run subtask 2')
  await Bun.sleep(50)

  expect(await sand.ask(guessRead, { session: internal.id })).toBeNull()
  expect(await sand.ask(guessRead, { session: sub.id })).toBeNull()
  expect(sand.requests('bg')).toHaveLength(4)
})

test('in-flight guessRead does not overwrite a newer guessChange or reset', async () => {
  const reads: Array<PromiseWithResolvers<Guess | null>> = []
  let onChange: ((payload: [string, Guess | null]) => void) | undefined
  const wire: Pick<Wire, 'call' | 'on'> = {
    call: (() => {
      const pending = Promise.withResolvers<Guess | null>()
      reads.push(pending)
      return pending.promise
    }) as Wire['call'],
    on: ((_event: unknown, handler: (payload: [string, Guess | null]) => void) => {
      onChange = handler
      return () => {
        onChange = undefined
      }
    }) as Wire['on'],
  }

  const guesses = createGuesses(wire)
  guesses.listen()
  const chat = { id: 's1', owner: 'thread' as const }

  expect(guesses.of(chat)).toBeUndefined()
  onChange!(['s1', { turn: 't1', text: 'Ship it' }])
  expect(guesses.of(chat)?.text).toBe('Ship it')

  reads[0]!.resolve(null)
  await Promise.resolve()
  expect(guesses.of(chat)?.text).toBe('Ship it')

  guesses.reset()
  expect(guesses.of(chat)).toBeUndefined()
  reads[1]!.resolve({ turn: 't2', text: 'From read' })
  await Promise.resolve()
  expect(guesses.of(chat)?.text).toBe('From read')

  guesses.reset()
  expect(guesses.of(chat)).toBeUndefined()
  const staleRead = reads[2]!
  guesses.reset()
  staleRead.resolve({ turn: 't0', text: 'Stale after reset' })
  await Promise.resolve()
  expect(guesses.of(chat)).toBeUndefined()
})
