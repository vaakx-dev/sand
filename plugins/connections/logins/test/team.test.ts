import { type Message, textOf } from '@sand/chats/contract'
import { notifySend, type Push } from '@sand/devices-notify/contract'
import { startHost, type TestHost } from '@sand/harness'
import { until } from '@sand/harness/until'
import { hub } from '@sand/host-hub/contract'
import { projectAgents } from '@sand/projects/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { askDecline, askWaiting, codeAnswer, loginAdd, loginChange } from '../src/contract'
import { browser, plugins, type Sand, said, start } from './fixture'

let sand: Sand | undefined
let host: TestHost | undefined
let hostHome: string | undefined

afterEach(async () => {
  await sand?.stop()
  await host?.stop()
  if (hostHome) rmSync(hostHome, { recursive: true, force: true })
  sand = host = hostHome = undefined
})

const run = async (bot: string, name: string, input: Record<string, unknown>) => {
  const conversation = sand!.sessions.require(bot)
  const context = { cwd: '.', signal: new AbortController().signal, conversation, turn: 't', progress() {}, wait: () => () => {}, messaged: new AbortController().signal }
  const result = await sand!.app.get(tools)!.run({ type: 'tool_call', id: name, name, input }, context)
  return result.content.map(block => (block.type === 'text' ? block.text : '')).join('')
}

const notices = (bot: string) =>
  sand!.sessions
    .require(bot)
    .path()
    .flatMap(entry => (entry.type === 'message' && (entry.data as Message).role === 'user' ? [textOf((entry.data as Message).content)] : []))

const waitingIn = async (session: string) => (await until(async () => (await sand!.ask(askWaiting, { session }))[0]))

test("a Team Lead uses the logins shared with its Project Lead, and its login, two-step code and secret needs go to the Project Lead, never the user", async () => {
  const pushed: Push[] = []
  hostHome = mkdtempSync(join(tmpdir(), 'sand-logins-host-'))
  host = await startHost(hostHome, [], app => void app.get(hub)!.handle(notifySend, async push => void pushed.push(push)))
  sand = await start([[said('Noted.')], [said('Noted again.')], [said('Noted once more.')]], {
    plugins: [...plugins, 'projects/projects', 'projects/turns', 'devices/notify'],
    host,
  })
  const fills = browser(sand)
  const agents = sand.app.get(projectAgents)!
  const atlas = agents.update(agents.ensureLead('veld').id, { name: 'Atlas' })
  const docs = agents.createTeam({ projectId: 'veld', name: 'Docs', domain: 'Guides' })
  const worker = sand.sessions.agent({ parent: docs.id, cwd: sand.home, title: 'Sign in' })
  const wiki = await sand.ask(loginAdd, { kind: 'website', name: 'Harbor wiki', site: 'wiki.example.com', username: 'docs-team', password: 'tide-pool-42' })
  await sand.ask(loginChange, { id: wiki.id, bots: [atlas.id] })
  const mail = await sand.ask(loginAdd, { kind: 'website', name: 'Orchard mail', site: 'mail.example.com', username: 'orchard', password: 'apple-core-7' })

  expect(await run(worker.id, 'login', { action: 'fill', login: wiki.id })).toBe('Filled username and password.')
  expect(fills).toEqual([{ site: 'wiki.example.com', username: 'docs-team', password: 'tide-pool-42' }])
  expect(await run(worker.id, 'login', { action: 'fill', login: mail.id })).toContain("the login Orchard mail isn't shared with this thread")

  const code = run(worker.id, 'login', { action: 'code', login: wiki.id, prompt: 'Enter the code we texted to ••• 1234' })
  const codeAsk = await waitingIn(worker.id)
  await until(() => notices(atlas.id).length === 2)
  await sand.ask(codeAnswer, { session: worker.id, id: codeAsk.id, code: '482913' })
  expect(await code).toBe('Filled code.')

  const secret = run(docs.id, 'login', { action: 'request_secret', title: 'Deploy token', reason: 'To publish the guides', once: false })
  const secretAsk = await waitingIn(docs.id)
  await until(() => notices(atlas.id).length === 3)
  await sand.ask(askDecline, { session: docs.id, id: secretAsk.id })
  expect(await secret).toContain('The user declined')

  const [unshared, twoStep, token] = notices(atlas.id)
  expect(unshared).toContain(`Child agent Docs (fromChildId: ${docs.id}): Wants the login Orchard mail, which isn't shared with it`)
  expect(twoStep).toContain(`Child agent Docs (fromChildId: ${docs.id}): Sign in to Harbor wiki: Enter the code we texted to ••• 1234`)
  expect(token).toContain(`Child agent Docs (fromChildId: ${docs.id}): Deploy token: To publish the guides`)
  expect(notices(docs.id)).toEqual([])
  expect(pushed).toEqual([])
})
