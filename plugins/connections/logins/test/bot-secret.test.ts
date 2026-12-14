import { type Message, type Session, textOf } from '@sand/chats/contract'
import { until } from '@sand/harness/until'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { answerEntry, loginsState, secretEntry, secretSave } from '../src/contract'
import { agentOf, answer, call, chatEntries, leaksIn, leaksInText, plugins, resultText, said, type Sand, start } from './fixture'

let folders: string[] = []

afterEach(() => {
  for (const made of folders) rmSync(made, { recursive: true, force: true })
  folders = []
})

const testPlugins = [...plugins, 'agent/mcp-server', 'agent/threads-mcp']

const delegateSub = (prompt: string) => call('agent', { action: 'create', role: 'sub', name: 'Do it', model: 'aide/m', prompt, notify: false })

const waitIdle = (sand: Sand, session: Session, text: string) =>
  until(() => {
    const spoke = session.path().some(entry => entry.type === 'message' && (entry.data as Message).role === 'assistant' && textOf((entry.data as Message).content) === text)
    return spoke && !sand.turns.current(session) ? true : undefined
  })

const folder = () => {
  const made = mkdtempSync(join(tmpdir(), 'sand-logins-bot-secret-'))
  folders.push(made)
  return made
}

const token = `rs_bot_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}_Typed`

const script = `const { TOKEN = '' } = process.env
await Bun.write(import.meta.dir + '/env.txt', new Bun.CryptoHasher('sha256').update(TOKEN).digest('hex'))
console.log('token=' + TOKEN)
`

test("a bot asks the user for a typed secret, which its agent then uses without the value reaching the model, a transcript or a file", async () => {
  const home = folder()
  const work = folder()
  await Bun.write(join(work, 'print.ts'), script)
  const logins: Record<string, string> = {}
  const sand = await start(
    [
      [call('login_request_secret', { title: 'Deploy token', reason: 'To deploy', once: false })],
      [delegateSub('Deploy with the Deploy token')],
      [said('Started it.')],
    ],
    { home, plugins: testPlugins },
    [[call('saved_login')], [call('shell', { command: `bun ${join(work, 'print.ts').replaceAll('\\', '/')}`, logins })], [said('Deployed with the token.')]],
  )
  try {
    const bot = sand.agent({ role: 'bot', name: 'Deployer', model: 'fake/m' })
    const botSession = sand.sessions.require(bot.id)
    expect(sand.app.get(tools)!.names(botSession)).toEqual(expect.arrayContaining(['login_fill', 'login_code', 'login_request_secret']))
    const botChat = chatEntries(sand, bot.id)
    sand.app.get(tools)!.register({
      name: 'saved_login',
      description: 'Find the login the bot saved',
      effect: 'read',
      input: z.object({}),
      run() {
        logins.TOKEN = (botChat().findLast(entry => entry.type === answerEntry)?.data as { login: string }).login
        return logins.TOKEN
      },
    })
    const ran = sand.turns.run(botSession, 'Deploy the site')
    await answer(sand, bot.id, botChat, secretEntry, secretSave, id => ({ session: bot.id, id, save: true, value: token }))
    await ran

    const agentId = await agentOf(sand, bot.id)
    const agent = chatEntries(sand, agentId)
    await waitIdle(sand, sand.sessions.require(agentId), 'Deployed with the token.')
    expect((await sand.ask(loginsState, {})).logins.find(login => login.id === logins.TOKEN)).toMatchObject({ bots: [bot.id], threads: [] })
    expect(await Bun.file(join(work, 'env.txt')).text()).toBe(new Bun.CryptoHasher('sha256').update(token).digest('hex'))
    expect(resultText(agent(), 'shell')).toContain('token=[secret: Deploy token]')

    const values = { token }
    for (const entries of [botChat(), agent()]) expect(leaksInText(JSON.stringify(entries), [], values)).toEqual([])
    expect([...sand.requests('fake'), ...sand.requests('aide')].flatMap(body => leaksInText(body, [], values))).toEqual([])
    expect((await leaksIn(home, values)).found).toEqual([])
  } finally {
    await sand.stop()
  }
})

