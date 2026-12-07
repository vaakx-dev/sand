import { type Message, type Session, textOf } from '@sand/chats/contract'
import { until } from '@sand/harness/until'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loginAdd, loginChange, loginUses } from '../src/contract'
import { browser, call, chatEntries, plugins, resultText, said, type Sand, start } from './fixture'

let home: string

afterEach(() => rmSync(home, { recursive: true, force: true }))

const testPlugins = [...plugins, 'agent/mcp-server', 'agent/threads-mcp']

const delegateSub = (prompt: string) => call('agent', { action: 'create', role: 'sub', name: 'Do it', model: 'aide/m', prompt, notify: true })

const waitIdle = (sand: Sand, session: Session, text: string) =>
  until(() => {
    const spoke = session.path().some(entry => entry.type === 'message' && (entry.data as Message).role === 'assistant' && textOf((entry.data as Message).content) === text)
    return spoke && !sand.turns.current(session) ? true : undefined
  })

const setUp = async () => {
  const sand = await start([], { home, plugins: testPlugins })
  const bot = sand.agent({ role: 'bot', name: 'Deployer', model: 'fake/m' })
  const key = await sand.ask(loginAdd, { kind: 'key', name: 'Deploy key', value: 'deploy-key-value' })
  const site = await sand.ask(loginAdd, { kind: 'website', name: 'Northbank', site: 'northbank.example', username: 'ana', password: 'bank-password' })
  for (const login of [key, site]) await sand.ask(loginChange, { id: login.id, bots: [bot.id] })
  const chat = sand.chat('fake/m')
  await sand.stop()
  return { bot: bot.id, key: key.id, site: site.id, chat: chat.id }
}

const asksEveryTime = (name: string) =>
  `Not used: the login ${name} is set to "Ask me every time", so agents can't use it. Tell the user: they can turn that off in the login's settings (Settings → Logins), or use it themselves.`

test("a bot's subagents use the bot's logins; any other thread, or anyone once a login asks every time, is refused and told how to allow it", async () => {
  home = mkdtempSync(join(tmpdir(), 'sand-logins-access-'))
  const ids = await setUp()
  const useKey = call('shell', { command: 'echo used', logins: { TOKEN: ids.key } })
  const fillSite = call('login', { action: 'fill', login: ids.site })
  const sand = await start(
    [
      [delegateSub('Deploy')],
      [said('Started it.')],
      [said('Subagent used both.')],
      [useKey],
      [said('User thread was refused.')],
      [delegateSub('Deploy again')],
      [said('Started again.')],
      [said('Subagent was refused.')],
    ],
    { home, plugins: testPlugins },
    [[useKey], [fillSite], [said('Used both.')], [useKey], [fillSite], [said('Was refused.')]],
  )
  try {
    const fills = browser(sand)
    const botChat = sand.sessions.require(ids.bot)
    await sand.turns.run(botChat, 'Deploy')
    const first = await until(() => sand.sessions.children(ids.bot)[0])
    await waitIdle(sand, sand.sessions.require(first.id), 'Used both.')
    await waitIdle(sand, botChat, 'Subagent used both.')
    expect(fills).toEqual([{ site: 'northbank.example', username: 'ana', password: 'bank-password' }])

    const chat = sand.sessions.require(ids.chat)
    expect(await sand.turns.run(chat, 'Deploy')).toMatchObject({ text: 'User thread was refused.' })
    expect(resultText(chatEntries(sand, chat.id)(), 'shell')).toBe(
      "Not used: the login Deploy key isn't shared with this thread. Tell the user: they can let it use the login in the login's settings (Settings → Logins), or use it themselves.",
    )

    for (const id of [ids.key, ids.site]) await sand.ask(loginChange, { id, ask: true })
    await sand.turns.run(botChat, 'Deploy again')
    const second = await until(() => sand.sessions.children(ids.bot).find(child => child.id !== first.id))
    await waitIdle(sand, sand.sessions.require(second.id), 'Was refused.')
    await waitIdle(sand, botChat, 'Subagent was refused.')
    const asked = chatEntries(sand, second.id)()
    expect(resultText(asked, 'shell')).toEndWith(asksEveryTime('Deploy key'))
    expect(resultText(asked, 'login')).toEndWith(asksEveryTime('Northbank'))
    expect(fills).toHaveLength(1)

    expect(await sand.ask(loginUses, { id: ids.key })).toEqual([
      { login: ids.key, at: expect.any(Number), action: 'env', owner: 'thread', conversation: first.id, title: expect.any(String), bot: ids.bot, grant: 'bot' },
    ])
    expect(await sand.ask(loginUses, { id: ids.site })).toEqual([
      { login: ids.site, at: expect.any(Number), action: 'fill', owner: 'thread', conversation: first.id, title: expect.any(String), bot: ids.bot, site: 'northbank.example', grant: 'bot' },
    ])
  } finally {
    await sand.stop()
  }
})
