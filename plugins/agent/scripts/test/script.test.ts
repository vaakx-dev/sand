import { type Session, slimEntry, textOf } from '@sand/chats/contract'
import { startSand } from '@sand/harness'
import { loginAdd, loginChange } from '@sand/logins/contract'
import { type Tool, tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { z } from 'zod'
import { server, sessionOpened } from '@sand/server/contract'
import { scriptEntry, type ScriptRun, scriptUpdateWire } from '../src/contract'
import { createStore } from '../src/web/store'

let sand: Awaited<ReturnType<typeof startSand>>

afterEach(() => sand.stop())

const start = () => startSand([{ id: 'parent', models: ['m'], replies: [], api: 'anthropic' }], { plugins: ['agent/scripts'] })

const script = async (session: Session, code: string, timeout_seconds?: number) => {
  const call = { type: 'tool_call', id: `script-${Bun.randomUUIDv7()}`, name: 'script', input: { title: 'Test', code, timeout_seconds } } as const
  const result = await sand.app.get(tools)!.run(call, { cwd: session.cwd, signal: new AbortController().signal, conversation: session, turn: 'test', progress: () => {}, wait: () => () => {}, messaged: new AbortController().signal })
  const saved = session.entries().find(entry => entry.type === scriptEntry && (entry.data as ScriptRun).id === call.id)?.data as ScriptRun | undefined
  return { text: textOf(result.content), failed: result.isError === true, saved }
}

const words: Tool<z.ZodObject<{ page: z.ZodNumber }>> = {
  name: 'words',
  description: 'The words on a page',
  input: z.object({ page: z.number() }),
  run: ({ page }) => (page > 2 ? Promise.reject(new Error(`No page ${page}`)) : `page ${page}: ${'word '.repeat(1000 * page)}`),
}

test('joining a running script replays completed and pending calls, then expansion reads the saved entry', async () => {
  sand = await start()
  const chat = sand.chat('parent/m')
  const other = sand.chat('parent/m')
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<string>()
  sand.app.get(tools)!.register({ ...words, run: ({ page }) => {
    if (page === 1) return 'first'
    started.resolve()
    return release.promise
  } })
  const work = script(chat, 'await tools.words({page:1}); await tools.words({page:2})')
  await started.promise
  let entries = chat.entries()
  const store = createStore({
    entries: () => entries,
    load: async (thread, id) => { entries = sand.sessions.require(thread).entriesById([id]) },
  })
  const replay = (session: Session) => {
    const opening = { info: session, entries: [], send: sand.app.get(server)!.broadcast }
    return sand.app.waterfall(sessionOpened, opening, session)
  }
  const ids: string[] = []
  const stop = sand.hear(scriptUpdateWire, update => {
    ids.push(update.head.id)
    store.keep(update, 'pc')
  })
  try {
    await replay(other)
    expect(ids).toEqual([])
    await replay(chat)
    expect(ids).toHaveLength(1)
    const view = { thread: chat.id, status: 'running', call: { type: 'tool_call', name: 'script', id: ids[0]!, input: {} } } as const
    const shown = () => store.run(view)?.calls.map(item => item.result && textOf(item.result.content))
    expect(shown()).toEqual(['first', undefined])
    await replay(chat)
    expect(shown()).toEqual(['first', undefined])
    release.resolve('second')
    const { saved } = await work
    expect(shown()).toEqual(['first', 'second'])
    entries = chat.entries().map(slimEntry)
    expect(store.run(view)?.callCount).toBe(2)
    expect(await store.expand(view)).toEqual(saved)
    expect(shown()).toEqual(['first', 'second'])
  } finally {
    release.resolve('second')
    await work
    stop()
  }
})

test('a script calls tools, keeps their results to itself and returns only what it prints, and the thread keeps every call it made', async () => {
  sand = await start()
  sand.app.get(tools)!.register(words)
  const thread = sand.chat('parent/m')

  const { text, failed, saved } = await script(
    thread,
    `const pages = await Promise.all([1, 2].map(page => tools.words({ page })))
    try { await tools.mcp__sand__words({ page: 3 }) } catch (error) { console.log(error.message) }
    globalThis.print("pages", pages.length)
    print("done")
    return pages.map(page => page.trim().split(' ').length - 2)`,
  )

  expect(failed).toBe(false)
  expect(text).toBe('No page 3\npages 2\ndone\n[\n  1000,\n  2000\n]')
  expect(saved?.status).toBe('done')
  expect(saved?.calls.map(({ call }) => call.input)).toEqual([{ page: 1 }, { page: 2 }, { page: 3 }])
  expect(saved?.calls.map(({ result }) => result?.isError === true)).toEqual([false, false, true])
})

test('a script that runs past its time limit is stopped, and the agent learns why and what it printed first', async () => {
  sand = await start()
  const thread = sand.chat('parent/m')

  const { text, failed, saved } = await script(thread, `console.log('working'); while (true) {}`, 1)

  expect(failed).toBe(true)
  expect(text).toStartWith('Stopped at the 1 second limit.')
  expect(text).toContain('working')
  expect(saved?.status).toBe('stopped')
})

test('a script that throws reports the error with its line', async () => {
  sand = await start()
  const thread = sand.chat('parent/m')

  const { text, failed, saved } = await script(thread, `const value = 1\nnull.field`)

  expect(failed).toBe(true)
  expect(text).toContain('TypeError')
  expect(text).toContain('script.js:2')
  expect(saved?.status).toBe('failed')
})

const snap: Tool<z.ZodObject<{}>> = {
  name: 'snap',
  description: 'Takes a picture',
  input: z.object({}),
  run: () => [{ type: 'text', text: 'one picture' }, { type: 'image', mediaType: 'image/png', hash: 'picture', size: 1 }],
}

test('images a script’s tools return and the tools it finds reach the agent, even when the script prints neither', async () => {
  sand = await start()
  sand.app.get(tools)!.group({ name: 'camera', label: 'Camera', summary: 'Pictures', load: 'on-demand' })
  sand.app.get(tools)!.register({ ...snap, group: 'camera' })
  const thread = sand.chat('parent/m')

  const call = { type: 'tool_call', id: 'script-media', name: 'script', input: { title: 'Test', code: `await tools.snap(); await tools.find_tools({ query: 'snap' }); console.log('done')` } } as const
  const result = await sand.app.get(tools)!.run(call, { cwd: thread.cwd, signal: new AbortController().signal, conversation: thread, turn: 'test', progress: () => {}, wait: () => () => {}, messaged: new AbortController().signal })

  expect(result.content).toEqual([
    { type: 'text', text: 'done' },
    { type: 'image', mediaType: 'image/png', hash: 'picture', size: 1 },
    { type: 'text', text: 'Loaded: snap' },
    { type: 'tool_reference', name: 'snap' },
  ])
})

test('a script’s time limit leaves out the time its tool calls take', async () => {
  sand = await start()
  sand.app.get(tools)!.register({ name: 'slow', description: 'Takes a while', input: z.object({}), run: () => Bun.sleep(1500).then(() => 'finally') })
  const thread = sand.chat('parent/m')

  const { text, failed } = await script(thread, `return await tools.slow()`, 1)

  expect(failed).toBe(false)
  expect(text).toBe('finally')
})

test('a script passes a saved login to a tool by its id, and its value is in neither the code, the saved calls nor what comes back', async () => {
  sand = await startSand([{ id: 'parent', models: ['m'], replies: [], api: 'anthropic' }], { plugins: ['agent/scripts', 'connections/logins'] })
  const value = `sk_live_${Bun.randomUUIDv7()}`
  const { id } = await sand.ask(loginAdd, { kind: 'key', name: 'Deploy key', value })
  const seen: string[] = []
  sand.app.get(tools)!.register({
    name: 'deploy',
    description: 'Deploys',
    input: z.object({ key: z.string() }),
    run: ({ key }) => {
      seen.push(key)
      return `deployed with ${key}`
    },
  })
  const thread = sand.chat('parent/m')
  await sand.ask(loginChange, { id, threads: [thread.id] })

  const { text, failed, saved } = await script(thread, `return await tools.deploy({ key: 'Bearer ' + login('${id}') })`)

  expect(failed).toBe(false)
  expect(seen).toEqual([`Bearer ${value}`])
  expect(text).not.toContain(value)
  expect(JSON.stringify(saved)).not.toContain(value)
})

test('the model calls tools directly, next to script, and a script calls the same tools', async () => {
  const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'call', id, name, input }) as const
  sand = await startSand(
    [{ id: 'parent', models: ['m'], api: 'anthropic', replies: [[call('direct', 'words', { page: 1 }), call('nested', 'script', { title: 'Count', code: 'return (await tools.words({ page: 2 })).length' })], [{ type: 'text', text: 'done' }]] }],
    { plugins: ['agent/scripts'] },
  )
  sand.app.get(tools)!.register(words)
  await sand.turns.run(sand.chat('parent/m'), 'go')

  const [first, second] = sand.requests('parent').map(body => JSON.parse(body))
  expect(first.tools.map((tool: { name: string }) => tool.name)).toEqual(['script', 'words'])
  const results = second.messages.at(-1).content.filter((block: { type: string }) => block.type === 'tool_result')
  expect(results.map((result: { is_error?: boolean }) => result.is_error ?? false)).toEqual([false, false])
})
