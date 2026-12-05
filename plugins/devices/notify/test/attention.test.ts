import { botCreate } from '@sand/bots/contract'
import { type Message, textOf } from '@sand/chats/contract'
import { startHost, startSand, type Sand, type TestHost } from '@sand/harness'
import { until } from '@sand/harness/until'
import { hub } from '@sand/host-hub/contract'
import { projectAgents } from '@sand/projects/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { notify, notifySend, type Push } from '../src/contract'

let sand: Sand | undefined
let host: TestHost | undefined
let hostHome: string | undefined

afterEach(async () => {
  await sand?.stop()
  await host?.stop()
  if (hostHome) rmSync(hostHome, { recursive: true, force: true })
  sand = host = hostHome = undefined
})

const said = (text: string) => [{ type: 'text' as const, text }]

const start = async (replies: ReturnType<typeof said>[]) => {
  const pushed: Push[] = []
  hostHome = mkdtempSync(join(tmpdir(), 'sand-notify-host-'))
  host = await startHost(hostHome, [], app => void app.get(hub)!.handle(notifySend, async push => void pushed.push(push)))
  sand = await startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic' }], {
    plugins: ['bots/bots', 'bots/turns', 'projects/projects', 'projects/turns', 'devices/notify'],
    host,
  })
  return { sand, pushed }
}

const userTexts = (sand: Sand, chat: string) =>
  sand.sessions
    .require(chat)
    .path()
    .flatMap(entry => (entry.type === 'message' && (entry.data as Message).role === 'user' ? [textOf((entry.data as Message).content)] : []))

test("a Team Lead and its workers never reach the user: their moments go to the Project Lead as notices naming them, and everyone else's reach the user's devices", async () => {
  const { sand, pushed } = await start([said('Hello.'), said('Noted.'), said('Noted again.')])
  const agents = sand.app.get(projectAgents)!
  const atlas = agents.update(agents.ensureLead('veld').id, { name: 'Atlas' })
  const docs = agents.createTeam({ projectId: 'veld', name: 'Docs', domain: 'Guides and help pages' })
  const errands = await sand.ask(botCreate, { name: 'Errands' })
  const worker = sand.sessions.agent({ parent: docs.id, cwd: sand.home, title: 'Check links' })
  const thread = sand.chat('fake/m')
  sand.sessions.rename(thread.id, 'Garden plan')
  const attention = sand.app.get(notify)!

  await sand.turns.run(thread, 'Plan the garden')
  await attention.routeAttention({ owner: 'project', id: docs.id }, { kind: 'needs', title: 'Docs', text: 'Wants the login Harbor wiki', leadNote: 'Share it, or ask the user.' })
  await attention.routeAttention({ owner: 'thread', id: worker.id }, { kind: 'failed', title: 'Stopped · out of memory', text: 'Check links used 3 GB' })
  await attention.routeAttention({ owner: 'bot', id: errands.id }, { kind: 'routine', title: 'Call Ana', text: 'Time to call Ana.' })
  await attention.routeAttention({ owner: 'project', id: atlas.id }, { kind: 'paused', title: 'Atlas', text: 'Reached its monthly limit' })
  await attention.routeAttention(undefined, { kind: 'needs', title: 'Shed PC', text: 'Needs your password to connect' })

  expect(pushed).toEqual([
    { kind: 'finished', title: 'Garden plan', text: 'Hello.', thread: thread.id },
    { kind: 'routine', title: 'Call Ana', text: 'Time to call Ana.', bot: errands.id },
    { kind: 'paused', title: 'Atlas', text: 'Reached its monthly limit', project: atlas.id },
    { kind: 'needs', title: 'Shed PC', text: 'Needs your password to connect' },
  ])

  await until(() => userTexts(sand, atlas.id).length === 2 && !sand.turns.current(sand.sessions.require(atlas.id)))
  const [asked, failed] = userTexts(sand, atlas.id)
  expect(asked).toStartWith(`<task-notification>\n<project>${docs.id}</project>\n<kind>team lead</kind>\n<label>Docs: Docs</label>\n<status>Needs you</status>`)
  expect(asked).toContain('Team Lead Docs: Wants the login Harbor wiki\n\nShare it, or ask the user.')
  expect(failed).toContain(`<status>Failed</status>`)
  expect(failed).toContain('Team Lead Docs: Check links used 3 GB')
  expect(failed).toContain(`(thread:${worker.id})`)
  expect(userTexts(sand, docs.id)).toEqual([])
  expect(new Set(sand.turns.list(sand.sessions.require(atlas.id)).map(turn => turn.origin))).toEqual(new Set(['agent']))
})
