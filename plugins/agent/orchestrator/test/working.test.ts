import type { Session } from '@sand/chats/contract'
import { pairPcs, startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { backgroundJobs } from '@sand/jobs/contract'
import { orchestrator, threadStop, workingChange } from '@sand/orchestrator/contract'
import type { Reply } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'

let sand: Sand
let box: Sand | undefined

afterEach(async () => {
  await Promise.all([sand.stop(), box?.stop()])
  box = undefined
})

const HOLD: Reply = [{ type: 'hold' }]

const spawnLocal = (model: string): Reply => [{ type: 'call', name: 'spawn_local', input: { model } }]

const spawnRemote = (pc: string): Reply => [{ type: 'call', name: 'spawn_remote', input: { pc, folder: tmpdir() } }]

const said = (text: string): Reply => [{ type: 'text', text }]

const running = (session: Session) => sand.turns.current(session)?.status === 'running'

const holdForever = (parent: Session) =>
  sand.app.get(backgroundJobs)!.start({
    parent,
    label: 'Watch the logs',
    command: 'tail -f build.log',
    cwd: parent.cwd,
    work: signal => new Promise(resolve => signal.addEventListener('abort', () => resolve('stopped'))),
    outlives: () => false,
    read: () => '',
    output: () => '',
  })

test("a starter's work counts only its own running subagents and background commands, not theirs", async () => {
  sand = await startSand(
    [
      { id: 'parent', models: ['m'], replies: [spawnLocal('child/m'), [{ type: 'text', text: 'Started it.' }]], api: 'anthropic' },
      { id: 'child', models: ['m'], replies: [spawnLocal('grand/m'), HOLD], api: 'anthropic' },
      { id: 'grand', models: ['m'], replies: [HOLD], api: 'anthropic' },
    ],
    { plugins: ['core/watch', 'core/agents', 'agent/jobs'] },
  )
  sand.tool('spawn_local', async ({ model }, context) => {
    const sent = await sand.app.get(orchestrator)!.start({
      prompt: 'Dig into it',
      model: String(model),
      origin: 'agent',
      clientRequestId: context.call.id,
      from: { id: context.conversation.id },
      subagent: { call: context.call.id, limits: { depth: 1 } },
    })
    return `Started ${sent.thread}.`
  })
  const parent = sand.sessions.require(sand.agent({ role: 'bot', name: 'Parent', model: 'parent/m' }).id)
  await sand.turns.run(parent, 'Go')
  const child = await until(() => sand.sessions.children(parent.id)[0])
  const grandchild = await until(() => sand.sessions.children(child.id)[0])
  await until(() => running(sand.sessions.require(child.id)) && running(sand.sessions.require(grandchild.id)))
  const job = holdForever(parent)
  holdForever(sand.sessions.require(child.id))

  const working = sand.app.get(orchestrator)!.working(parent.id)
  expect(working.subagents).toEqual([sand.turns.current(sand.sessions.require(child.id))!.started])
  expect(working.background).toEqual([job.started])
})

const registerSpawnRemote = (instance: Sand) => {
  instance.tool('spawn_remote', async ({ pc, folder }, context) => {
    const sent = await instance.app.get(orchestrator)!.start({
      prompt: 'Dig into it',
      cwd: String(folder),
      origin: 'agent',
      clientRequestId: context.call.id,
      from: { id: context.conversation.id },
      subagent: { call: context.call.id, limits: { depth: 1 }, pc: String(pc) },
    })
    return `Started ${sent.thread}.`
  })
}

test('a subagent on another PC counts as working, live, while it sits idle waiting on its own subagent, until that one stops', async () => {
  sand = await startSand(
    [
      { id: 'child', models: ['m'], replies: [HOLD], api: 'anthropic' },
      { id: 'parent', models: ['m'], replies: [spawnRemote('box'), said('Started it.'), said('Noted.')], api: 'anthropic' },
    ],
    { plugins: ['core/watch', 'core/agents'] },
  )
  box = await startSand([{ id: 'child', models: ['m'], replies: [spawnRemote('home'), said('Started it.'), said('Noted.')], api: 'anthropic' }], {
    plugins: ['core/watch', 'core/agents'],
  })
  registerSpawnRemote(sand)
  registerSpawnRemote(box)
  pairPcs(sand, box)
  const parent = sand.chat('parent/m')
  const working = () => sand.app.get(orchestrator)!.working(parent.id).subagents
  let shown = 0
  sand.app.on(workingChange, starter => void (starter === parent.id && (shown = working().length)))

  await sand.turns.run(parent, 'Go')
  const child = await until(() => box!.sessions.children(parent.id)[0])
  const grandchild = await until(() => sand.sessions.children(child.id)[0])
  await until(() => running(sand.sessions.require(grandchild.id)) && !box!.turns.current(box!.sessions.require(child.id)))

  await until(() => shown === 1)
  expect(working()).toEqual([sand.turns.current(sand.sessions.require(grandchild.id))!.started])

  await sand.ask(threadStop, { session: grandchild.id })
  await until(() => shown === 0)
  expect(working()).toEqual([])
})
