import type { Conversation } from '@sand/engine/contract'
import { expect, test } from 'bun:test'
import { z } from 'zod'
import { createCatalog } from '../src/catalog/catalog'
import type { Choices } from '../src/catalog/choices'
import { findName, type ToolLoad } from '../src/contract'

const conversation: Conversation = {
  id: 'c',
  role: 'thread',
  cwd: '.',
  append() {
    throw new Error('the catalog does not write')
  },
  path: () => [],
  entries: () => [],
}

const memoryChoices = (): Choices => {
  const saved = new Map<string, ToolLoad>()
  return { get: group => saved.get(group), set: async (group, load) => void saved.set(group, load) }
}

const context = { cwd: '.', signal: new AbortController().signal, conversation, turn: 't', progress() {}, wait: () => () => {}, messaged: new AbortController().signal }

const call = (name: string) => ({ type: 'tool_call' as const, id: name, name, input: {} })

const startCatalog = () => {
  const ran: string[] = []
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.group({ name: 'risky', label: 'Risky', summary: 'risky tools', load: 'off' })
  catalog.register({
    name: 'risky_act',
    group: 'risky',
    description: 'acts',
    environment: 'risky note',
    input: z.object({}),
    run() {
      ran.push('risky_act')
      return 'acted'
    },
  })
  return { catalog, ran }
}

test('a tool in a group that is off cannot be listed, noted, found or run, even by name', async () => {
  const { catalog, ran } = startCatalog()
  expect(catalog.specs([], conversation).map(spec => spec.name)).toEqual([])
  expect(catalog.notes(conversation)).toEqual([])
  expect(await catalog.run(call('risky_act'), context)).toMatchObject({ isError: true, content: [{ text: 'Unknown tool: risky_act' }] })
  expect(ran).toEqual([])
})

test('turning the group on lets the tool run', async () => {
  const { catalog, ran } = startCatalog()
  await catalog.choose('risky', 'on-demand')
  expect(await catalog.run(call('risky_act'), context)).toMatchObject({ content: [{ text: 'acted' }] })
  expect(catalog.notes(conversation)).toEqual(['risky note'])
  await catalog.choose('risky', 'off')
  expect(await catalog.run(call('risky_act'), context)).toMatchObject({ isError: true })
  expect(ran).toEqual(['risky_act'])
})

test('a gate sees what a call does and its refusal stops the call', async () => {
  const { catalog, ran } = startCatalog()
  await catalog.choose('risky', 'always')
  const acts: unknown[] = []
  const ungate = catalog.gate(async act => {
    acts.push(act)
    return 'Not run: denied'
  })
  expect(await catalog.run(call('risky_act'), context)).toMatchObject({ isError: true, content: [{ text: 'Not run: denied' }] })
  expect(acts).toEqual([{ effect: 'run' }])
  ungate()
  expect(await catalog.run(call('risky_act'), context)).toMatchObject({ content: [{ text: 'acted' }] })
  expect(ran).toEqual(['risky_act'])
})

const named = (name: string, replaces?: string[]) => ({ name, description: name, input: z.object({}), ...(replaces && { replaces }), run: () => name })

test('a second tool under a taken name fails to register, naming where both came from', () => {
  const { catalog } = startCatalog()
  expect(() => catalog.register(named('risky_act'))).toThrow(/Tool "risky_act" from .*catalog\.test\.ts.* clashes with the one from .*catalog\.test\.ts/)
  expect(() => catalog.register(named(findName))).toThrow('takes the name of the built-in tool search')
})

test('a tool takes a name again once the first is gone, or when one of them replaces the other', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.register(named('look'))()
  catalog.register(named('look'))
  catalog.register(named('look', ['look']))
  expect(catalog.specs([], conversation).map(spec => spec.name)).toEqual(['look'])
  expect(await catalog.run(call('look'), context)).toMatchObject({ content: [{ text: 'look' }] })
})

test('a tool can stay loaded for some roles while others find it in its group', () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.group({ name: 'notes', label: 'Notes', summary: 'note tools', load: 'off' })
  catalog.register({ ...named('note_edit'), group: 'notes', always: ['bot'] })
  expect(catalog.specs([], { ...conversation, role: 'bot' }).map(spec => spec.name)).toEqual(['note_edit'])
  expect(catalog.specs([], conversation)).toEqual([])
})

test('a tool with always: [bot] auto-loads for bot role and stays on-demand for threads', () => {
  const roles = new Map<string, 'thread' | 'bot'>([['b', 'bot']])
  const catalog = createCatalog(memoryChoices(), () => {}, chat => roles.get(chat.id) ?? chat.role ?? 'thread')
  catalog.group({ name: 'schedules', label: 'Schedules', summary: 'routines and watches', load: 'on-demand' })
  catalog.register({ ...named('schedule'), group: 'schedules', always: ['bot'] })

  const bot = { ...conversation, id: 'b', role: undefined }
  expect(catalog.specs([], bot).map(spec => ({ name: spec.name, deferred: spec.deferred !== undefined }))).toEqual([{ name: 'schedule', deferred: false }])
  expect(catalog.specs([], conversation).map(spec => ({ name: spec.name, deferred: spec.deferred !== undefined }))).toEqual([
    { name: findName, deferred: false },
    { name: 'schedule', deferred: true },
  ])
})

test('a restriction keeps a tool from being listed or run', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  for (const name of ['look', 'other']) catalog.register(named(name))
  catalog.restrict(tool => tool.name === 'look')
  expect(catalog.specs([], conversation).map(spec => spec.name)).toEqual(['look'])
  expect(await catalog.run(call('other'), context)).toMatchObject({ isError: true, content: [{ text: 'Unknown tool: other' }] })
  expect(await catalog.run(call('look'), context)).toMatchObject({ content: [{ text: 'look' }] })
})

test('a restriction can block by group and effect across specs, names, tool search and run', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.group({ name: 'computer', label: 'Computer', summary: 'browser and desktop', load: 'on-demand' })
  catalog.group({ name: 'notes', label: 'Notes', summary: 'note tools', load: 'on-demand' })
  catalog.register({ ...named('computer_click'), group: 'computer', effect: 'read' })
  catalog.register({ ...named('note_read'), group: 'notes', effect: 'read' })
  catalog.register({ ...named('read'), effect: 'read' })
  catalog.register({ ...named('edit'), effect: 'write' })
  catalog.register({ ...named('shell'), effect: 'run' })
  catalog.restrict(tool => tool.group !== 'computer' && tool.effect !== 'write' && tool.effect !== 'run')

  const find = (query: string) => ({ type: 'tool_call' as const, id: query, name: findName, input: { query } })
  const texts = async (query: string) => (await catalog.run(find(query), context)).content.flatMap(item => (item.type === 'text' ? [item.text] : []))

  expect(catalog.specs([], conversation).map(spec => spec.name)).toEqual(['read', findName, 'note_read'])
  expect(catalog.names(conversation).sort()).toEqual([findName, 'note_read', 'read'])
  expect(catalog.specs([], conversation).find(spec => spec.name === findName)?.description).not.toContain('computer')
  expect(await texts('computer')).toEqual(["The computer group isn't available in this chat."])
  expect(await texts('computer_click')).toEqual(["computer_click isn't available in this chat."])
  expect(await texts('edit')).toEqual(["edit isn't available in this chat."])
  expect(await texts('shell')).toEqual(["shell isn't available in this chat."])
  expect(await catalog.run(call('computer_click'), context)).toMatchObject({ isError: true, content: [{ text: 'Unknown tool: computer_click' }] })
  expect(await catalog.run(call('edit'), context)).toMatchObject({ isError: true, content: [{ text: 'Unknown tool: edit' }] })
  expect(await catalog.run(call('shell'), context)).toMatchObject({ isError: true, content: [{ text: 'Unknown tool: shell' }] })
  expect(await catalog.run(call('read'), context)).toMatchObject({ content: [{ text: 'read' }] })
})

test('default load resolvers promote or demote tools per conversation, overriding tool.always and group defaults', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.group({ name: 'notes', label: 'Notes', summary: 'note tools', load: 'on-demand' })
  catalog.register({ ...named('note_read'), group: 'notes' })
  catalog.register({ ...named('note_edit'), group: 'notes', always: ['bot'] })
  catalog.register(named('shell'))
  const bot: Conversation = { ...conversation, id: 'b', role: 'bot' }
  const botContext = { ...context, conversation: bot }

  const disposeFirst = catalog.defaults((tool, chat) => {
    if (chat.role !== 'bot') return undefined
    if (tool.name === 'note_read') return 'always'
    if (tool.name === 'note_edit') return 'on-demand'
    if (tool.name === 'shell') return 'off'
    return undefined
  })
  const disposeSecond = catalog.defaults((tool, chat) => (chat.role === 'bot' && tool.name === 'note_read' ? 'off' : undefined))

  const botSpecs = catalog.specs([], bot)
  expect(botSpecs.map(spec => ({ name: spec.name, deferred: spec.deferred !== undefined }))).toEqual([
    { name: 'note_read', deferred: false },
    { name: findName, deferred: false },
    { name: 'note_edit', deferred: true },
  ])
  expect(catalog.names(bot).sort()).toEqual([findName, 'note_edit', 'note_read'])
  expect(await catalog.run(call('shell'), botContext)).toMatchObject({ isError: true, content: [{ text: 'Unknown tool: shell' }] })

  const threadSpecs = catalog.specs([], conversation)
  expect(threadSpecs.map(spec => ({ name: spec.name, deferred: spec.deferred !== undefined }))).toEqual([
    { name: 'shell', deferred: false },
    { name: findName, deferred: false },
    { name: 'note_edit', deferred: true },
    { name: 'note_read', deferred: true },
  ])

  disposeFirst()
  expect(catalog.specs([], bot).map(spec => ({ name: spec.name, deferred: spec.deferred !== undefined }))).toEqual([
    { name: 'note_edit', deferred: false },
    { name: 'shell', deferred: false },
  ])
  disposeSecond()
  expect(catalog.specs([], bot).map(spec => ({ name: spec.name, deferred: spec.deferred !== undefined }))).toEqual([
    { name: 'note_edit', deferred: false },
    { name: 'shell', deferred: false },
    { name: findName, deferred: false },
    { name: 'note_read', deferred: true },
  ])
})

test('the tool search offers only what the chat may use, says when a named tool is not, and tells loaded tools apart', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.group({ name: 'notes', label: 'Notes', summary: 'note tools', load: 'on-demand' })
  for (const name of ['note_read', 'note_write']) catalog.register({ ...named(name), group: 'notes' })
  catalog.restrict(tool => tool.name !== 'note_write')
  const find = (query: string) => ({ type: 'tool_call' as const, id: query, name: findName, input: { query } })
  const texts = async (query: string) => (await catalog.run(find(query), context)).content.flatMap(item => (item.type === 'text' ? [item.text] : []))
  const loadedBefore = { role: 'user' as const, content: [{ type: 'tool_result' as const, callId: 'x', content: [{ type: 'tool_reference' as const, name: 'note_read' }] }] }

  expect(catalog.specs([], conversation).find(spec => spec.name === findName)?.description).toEndWith('- notes: note tools (note_read)')
  expect(await texts('note_write')).toEqual(["note_write isn't available in this chat."])
  expect(await texts('notes')).toEqual(['Loaded: note_read'])
  catalog.specs([loadedBefore], conversation)
  expect(await texts('notes')).toEqual(['Already loaded: note_read'])
})

test('the tool search reports matching tools that are always loaded as already loaded, without loading them again', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.group({ name: 'web', label: 'Web', summary: 'fetch pages', load: 'on-demand' })
  catalog.group({ name: 'screen', label: 'Screen', summary: 'see and use a browser', load: 'always' })
  catalog.register({ ...named('web_fetch'), group: 'web', description: 'Fetch a page as text, no browser needed' })
  catalog.register({ ...named('screen_click'), group: 'screen', description: 'Click in the browser' })
  const search = { type: 'tool_call' as const, id: 's', name: findName, input: { query: 'browser' } }

  expect((await catalog.run(search, context)).content).toEqual([
    { type: 'text', text: 'Loaded: web_fetch\nAlready loaded: screen_click' },
    { type: 'tool_reference', name: 'web_fetch' },
  ])
})

test('a result hints once per chat how to load the on-demand tools it points to, unless they are loaded, and the tool list stays the same', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.group({ name: 'notes', label: 'Notes', summary: 'note tools', load: 'on-demand' })
  for (const name of ['note_read', 'note_write']) catalog.register({ ...named(name), group: 'notes' })
  catalog.register({ ...named('jot'), hint: () => ({ tools: ['note_read', 'note_write'], purpose: 'to read it back' }) })
  const texts = async (chat: Conversation) => (await catalog.run(call('jot'), { ...context, conversation: chat })).content.flatMap(item => (item.type === 'text' ? [item.text] : []))
  const references = ['note_read', 'note_write'].map(name => ({ type: 'tool_reference' as const, name }))
  const loaded = { role: 'user' as const, content: [{ type: 'tool_result' as const, callId: 'x', content: references }] }
  const other = { ...conversation, id: 'other' }
  const listed = catalog.specs([], conversation)

  expect(await texts(conversation)).toEqual(['jot', 'Load note_read and note_write with find_tools("notes") to read it back.'])
  expect(await texts(conversation)).toEqual(['jot'])
  expect(catalog.specs([], conversation)).toEqual(listed)
  catalog.specs([loaded], other)
  expect(await texts(other)).toEqual(['jot'])
})

test('a relay skips the gate, since each call it makes is checked on its own', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.register({ ...named('relay'), relay: true })
  catalog.register(named('look'))
  catalog.gate(async () => 'Not run: denied')
  expect(await catalog.run(call('relay'), context)).toMatchObject({ content: [{ text: 'relay' }] })
  expect(await catalog.run(call('look'), context)).toMatchObject({ isError: true, content: [{ text: 'Not run: denied' }] })
})

test('invalid tool input groups consecutive field errors and shows the required shape', async () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  catalog.register({
    name: 'demo_edit',
    description: 'edits a file',
    input: z.object({ edits: z.array(z.object({ path: z.string(), content: z.string() })) }),
    run: () => 'ok',
  })
  const reply = await catalog.run({ type: 'tool_call', id: 'bad-1', name: 'demo_edit', input: { edits: [{}, {}, {}, {}, {}, { path: 'a', content: 'ok' }, {}] } }, context)
  expect(reply.isError).toBe(true)
  const text = reply.content[0]?.type === 'text' ? reply.content[0].text : ''
  expect(text).toContain('Invalid input:')
  expect(text).toContain('edits[0..4].path:')
  expect(text).toContain('edits[0..4].content:')
  expect(text).toContain('edits[6].path:')
  expect(text).toContain('Required: { edits }')
  expect(text.length).toBeLessThan(400)
})

test('the same tool keeps its compiled schema across catalog changes but a replacement gets its own', () => {
  const catalog = createCatalog(memoryChoices(), () => {})
  const tool = { name: 'read', description: 'Read', input: z.object({ path: z.string() }), run: () => '' }
  const remove = catalog.register(tool)
  const first = catalog.specs([], conversation)[0]!
  catalog.register({ ...tool, name: 'write' })
  expect(catalog.specs([], conversation)[0]).toBe(first)
  remove()
  catalog.register({ ...tool, input: z.object({ id: z.number() }) })
  expect(catalog.specs([], conversation)[0]!.inputSchema).toMatchObject({ required: ['id'] })
})
