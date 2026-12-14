import { type Message, textOf } from '@sand/chats/contract'
import { type SandOptions, startSand } from '@sand/harness'
import { answerEntry, type AskAnswer, loginAdd, loginsState } from '@sand/logins/contract'
import type { Reply } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loginAsksTool, loginVaultTool } from '../src/tools'

Bun.env.SAND_KEYCHAIN = 'off'

let home: string

afterEach(() => rmSync(home, { recursive: true, force: true }))

const tag = crypto.randomUUID().replaceAll('-', '').slice(0, 12)

const values = { key: `sk_${tag}_Deploy`, password: `Pw-${tag}-Shop`, token: `tok_${tag}_Answered` }

const plugins = ['connections/logins', 'agent/mcp-server', 'agent/logins-mcp']

const start = (replies: Reply[], options: SandOptions = {}) => startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic' }], { plugins, home, ...options })

const call = (name: string, input: Record<string, unknown> = {}): Reply => [{ type: 'call', name, input }]

const said = (text: string): Reply => [{ type: 'text', text }]

const results = (entries: { type: string; data: unknown }[]) => {
  const blocks = entries.flatMap(entry => (entry.type === 'message' ? (entry.data as Message).content : []))
  const labels = new Map(
    blocks.flatMap(block => {
      if (block.type !== 'tool_call') return []
      const action = typeof block.input === 'object' && block.input && 'action' in block.input ? String(block.input.action) : block.name
      return [[block.id, action] as const]
    }),
  )
  return Object.fromEntries(blocks.flatMap(block => (block.type === 'tool_result' ? [[labels.get(block.callId) ?? '', textOf(block.content)] as const] : [])))
}

const leaked = (text: string) => [...Object.values(values), '[secret:'].filter(value => text.includes(value))

test('a thread adds a login, shares another with itself and lists its access through its tools, and no value comes back', async () => {
  home = mkdtempSync(join(tmpdir(), 'sand-logins-mcp-'))
  const first = await start([])
  const shop = await first.ask(loginAdd, { kind: 'website', name: 'Shop', site: 'shop.example', username: 'buyer', password: values.password })
  const chat = first.chat('fake/m').id
  await first.stop()

  const sand = await start([
    call('login_vault', { action: 'add', kind: 'key', name: 'Deploy key', value: values.key }),
    call('login_vault', { action: 'change', id: shop.id, threads: [chat] }),
    call('login_vault', { action: 'list' }),
    said('Done.'),
  ])
  try {
    const thread = sand.sessions.require(chat)
    expect(await sand.turns.run(thread, 'Save the deploy key and use the shop login')).toMatchObject({ text: 'Done.' })

    const shown = results(thread.path())
    expect(Object.keys(shown).sort()).toEqual(['add', 'change', 'list'])
    expect(shown.list).toContain(`- ${shop.id}: Shop (website, shop.example) — your access: allowed; shared with threads: ${chat}; bots: none`)
    expect(shown.list).toContain(`: Deploy key (key) — your access: allowed; shared with threads: ${chat}; bots: none`)
    expect(Object.values(shown).flatMap(leaked)).toEqual([])

    const outside = await sand.askAs({ device: 'outside', kind: 'agent' })(loginsState, {})
    expect(outside.logins.map(login => login.access)).toEqual([undefined, undefined])
    expect(leaked(JSON.stringify(outside))).toEqual([])

    const limited = String(await loginVaultTool.run({ action: 'list', limit: 1 }, { call: sand.askAs({ device: 'outside', kind: 'agent' }) }))
    expect(limited).toContain('Showing 1 of 2 logins.')
  } finally {
    await sand.stop()
  }
})

test('an outside agent finds a waiting secret request and answers it; the asking thread gets a login, never the value', async () => {
  home = mkdtempSync(join(tmpdir(), 'sand-logins-mcp-'))
  const sand = await start([call('login', { action: 'request_secret', title: 'Deploy token', reason: 'To deploy', once: false }), said('Saved.')])
  try {
    const thread = sand.chat('fake/m')
    const ran = sand.turns.run(thread, 'Deploy')
    const context = { call: sand.askAs({ device: 'outside', kind: 'agent' }) }
    let waiting = ''
    for (let tries = 0; tries < 500 && !waiting.startsWith('- '); tries++) {
      await Bun.sleep(10)
      waiting = String(await loginAsksTool.run({ action: 'waiting' }, context))
    }
    const [, id] = waiting.match(new RegExp(`^- (\\S+) in ${thread.id}: secret "Deploy token": To deploy$`)) ?? []
    expect(id).toBeDefined()

    await loginAsksTool.run({ action: 'answer_secret', session: thread.id, id: id!, save: true, value: values.token }, context)
    expect(await ran).toMatchObject({ text: 'Saved.' })

    const answered = thread.path().find(entry => entry.type === answerEntry)?.data as AskAnswer
    expect(answered.status).toBe('saved')
    expect((await sand.ask(loginsState, {})).logins).toMatchObject([{ id: answered.login, name: 'Deploy token', threads: [thread.id] }])
    expect(leaked(JSON.stringify(results(thread.path())))).toEqual([])
  } finally {
    await sand.stop()
  }
})
