import { startSand, type Sand } from '@sand/harness'
import { afterEach, expect, test } from 'bun:test'
import { scopeError } from 'drydock'
import { type AppPlan, llmModels, llmPlans, type LLMRequest, loginLogout, modelsRefresh, statelessCaps } from '../src/contract'

let sand: Sand

afterEach(() => sand.stop())

async function setup(refusal?: Error) {
  sand = await startSand([])
  const logs: string[] = []
  sand.app.on(scopeError, (_, error) => void logs.push(String(error)))
  let signedIn = true
  let reads = 0
  const opened: string[] = []
  let names: string[] = ['blue', 'green']
  const plan: AppPlan = {
    id: 'paint',
    label: 'Paint',
    name: 'Paint',
    app: 'Paint',
    detail: '',
    logo: 'paint',
    install: '',
    caps: { ...statelessCaps(), native: true },
    toolLoading: 'fixed',
    status: async () => ({ installed: true, signedIn }),
    signIn: async () => {
      throw new Error('Unused')
    },
    signOut: async () => {
      signedIn = false
    },
    async models() {
      reads++
      return names.map(name => ({ name, label: name, context: 32000 }))
    },
    async open({ model }, output) {
      opened.push(model)
      return {
        send() {
          output.call({ id: 'c1', name: 'repaint', input: {} })
          output.pause()
        },
        answer() {
          if (refusal) return output.fail(refusal)
          output.text(model)
          output.finish()
        },
        async close() {},
        async interrupt() {},
      }
    },
  }
  const ready = Promise.withResolvers<void>()
  const stop = sand.app.on(llmModels, () => {
    if (sand.llm.find?.('paint/blue')) ready.resolve()
  })
  const remove = sand.app.get(llmPlans)!.register(plan)
  await ready.promise
  stop()
  return {
    logs,
    plan,
    remove,
    opened,
    reads: () => reads,
    offer: (...models: string[]) => {
      names = models
    },
    refresh: () => sand.ask(modelsRefresh, { source: 'paint' }),
  }
}

test('empty and failed discoveries keep model metadata until sign-out', async () => {
  const source = await setup()
  source.offer()
  await source.refresh()
  expect(sand.llm.find?.('paint/blue')?.context).toBe(32000)
  expect(source.logs.some(line => /paint.*empty/i.test(line))).toBe(true)
  source.plan.models = async () => {
    throw new Error('Connection closed')
  }
  await source.refresh()
  expect(sand.llm.find?.('paint/blue')?.context).toBe(32000)
  await source.refresh()
  expect(source.logs.filter(line => /paint.*Connection closed/.test(line))).toHaveLength(1)
  await sand.ask(loginLogout, { account: 'paint' })
  expect(sand.llm.find?.('paint/blue')).toBeUndefined()
  await expect(sand.turns.run(sand.chat('paint/blue'), 'Go')).rejects.toThrow(/no .* account is signed in/)
})

test('a tool turn survives a catalog omission even when another model replaces it', async () => {
  const source = await setup()
  let retained: number | undefined
  sand.tool('repaint', async () => {
    source.offer('green', 'red')
    await source.refresh()
    retained = sand.llm.find?.('paint/blue')?.context
    await source.refresh()
    return 'done'
  })
  const result = await sand.turns.run(sand.chat('paint/blue'), 'Go')
  expect(result.text).toBe('blue')
  expect(retained).toBe(32000)
  expect(sand.llm.find?.('paint/red')).toBeDefined()
  expect(sand.llm.find?.('paint/blue')).toBeUndefined()
  expect(source.reads()).toBe(4)
  expect(source.logs.some(line => /paint.*blue/.test(line))).toBe(true)
})

test('concurrent misses share one refresh and a genuine miss stops before sending', async () => {
  const source = await setup()
  source.offer('blue', 'green', 'red')
  const ask = (model: string) => sand.turns.run(sand.chat(model), 'Go')
  sand.tool('repaint', () => 'done')
  const results = await Promise.all([ask('paint/red'), ask('paint/red')])
  expect(results.map(result => result.text)).toEqual(['red', 'red'])
  expect(source.reads()).toBe(2)
  await expect(ask('paint/unknown')).rejects.toThrow('Unknown model "paint/unknown"')
  expect(source.reads()).toBe(3)
  const stream = () => sand.llm.stream({ model: 'paint/typo', messages: [], system: '', tools: [] })[Symbol.asyncIterator]().next()
  const misses = await Promise.allSettled([stream(), stream()])
  for (const miss of misses) expect(miss).toMatchObject({ status: 'rejected', reason: new Error('Unknown model "paint/typo"') })
  expect(source.reads()).toBe(4)
  expect(source.opened).toEqual(['red', 'red'])
  expect(source.logs).toEqual([])
})

test('an undiscovered model on an added account routes through its plan only for continuing turns', async () => {
  sand = await startSand([
    { id: 'paint', api: 'anthropic', models: ['blue'], replies: [[{ type: 'text', text: 'red' }]] },
    { id: 'paint-2', of: 'paint', api: 'anthropic', models: ['blue'], replies: [] },
  ])
  const model = 'paint-2/red'
  expect(sand.llm.provider?.(model).id).toBe('paint')
  const request = { model, messages: [], system: '', tools: [] }
  await expect(sand.llm.stream(request)[Symbol.asyncIterator]().next()).rejects.toThrow(`Unknown model "${model}"`)
  const thread = { id: 't', generation: 0, fresh: false, seenHead: null, cwd: sand.home }
  const stream = sand.llm.stream({ ...request, thread })[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ type: 'start', model: 'paint/red' })
  await stream.return?.()
})

test('aborting one miss leaves shared discovery running for the other caller', async () => {
  const source = await setup()
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const models = source.plan.models
  source.offer('blue', 'green', 'red')
  source.plan.models = async () => {
    started.resolve()
    await finish.promise
    return models()
  }
  const controller = new AbortController()
  const request: LLMRequest = { model: 'paint/red', messages: [{ role: 'user', content: [{ type: 'text', text: 'Go' }] }], system: '', tools: [] }
  const cancelled = sand.llm.stream(request, controller.signal)[Symbol.asyncIterator]().next()
  const other = sand.llm.stream(request)[Symbol.asyncIterator]()
  const waiting = other.next()
  await started.promise
  controller.abort()
  try {
    await expect(Promise.race([cancelled, Bun.sleep(0)])).rejects.toBe(controller.signal.reason)
  } finally {
    finish.resolve()
  }
  expect((await waiting).value).toMatchObject({ type: 'start', model: 'paint/red' })
  await other.return?.()
  expect(source.reads()).toBe(2)
})

test('the provider can reject a continuing model after it disappears from discovery', async () => {
  const source = await setup(new Error('This model has been retired'))
  sand.tool('repaint', async () => {
    source.offer('green')
    await source.refresh()
    await source.refresh()
    return 'done'
  })
  await expect(sand.turns.run(sand.chat('paint/blue'), 'Go')).rejects.toThrow('This model has been retired')
  expect(source.logs.some(line => /paint.*2 to 1.*blue/.test(line))).toBe(true)
})

test('an old discovery cannot repopulate a removed provider after it reconnects', async () => {
  const source = await setup()
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  source.plan.models = async () => {
    started.resolve()
    await finish.promise
    return [{ name: 'old', label: 'Old' }]
  }
  const stale = source.refresh()
  await started.promise
  source.remove()
  expect(sand.llm.find?.('paint/blue')).toBeUndefined()
  sand.app.get(llmPlans)!.register({ ...source.plan, models: async () => [{ name: 'new', label: 'New' }] })
  await source.refresh()
  finish.resolve()
  await stale
  expect(sand.llm.models?.().map(model => model.id)).toEqual(['paint/new'])
})
