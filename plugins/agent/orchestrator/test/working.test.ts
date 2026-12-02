import type { Session } from '@sand/chats/contract'
import { pairPcs, startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { backgroundJobs } from '@sand/jobs/contract'
import { orchestrator, threadStop, workingChange } from '@sand/orchestrator/contract'
import type { Reply } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let sand: Sand
let box: Sand | undefined

afterEach(async () => {
  await Promise.all([sand.stop(), box?.stop()])
  box = undefined
})

const HOLD: Reply = [{ type: 'hold' }]

const delegate = (input: Record<string, unknown> = {}): Reply => [{ type: 'call', name: 'agent', input: { label: 'Dig', task: 'Dig into it', does: 'build', background: true, ...input } }]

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
      { id: 'parent', models: ['m'], replies: [delegate(), [{ type: 'text', text: 'Started it.' }]], api: 'anthropic' },
      { id: 'child', models: ['m'], replies: [delegate({ agent: 'grand' }), HOLD], api: 'anthropic' },
      { id: 'grand', models: ['m'], replies: [HOLD], api: 'anthropic' },
    ],
    { plugins: ['core/watch', 'agent/subagents', 'agent/jobs'], options: { model: { subagent: { model: 'child/m' } } } },
  )
  await Bun.write(join(sand.home, 'agents', 'grand.md'), '---\ndescription: Goes deeper.\nmodel: grand/m\n---\nGo deeper.')
  const parent = sand.chat('parent/m')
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

test('a subagent on another PC counts as working, live, while it sits idle waiting on its own subagent, until that one stops', async () => {
  sand = await startSand(
    [
      { id: 'child', models: ['m'], replies: [HOLD], api: 'anthropic' },
      { id: 'parent', models: ['m'], replies: [delegate({ pc: 'box', folder: tmpdir() }), said('Started it.'), said('Noted.')], api: 'anthropic' },
    ],
    { plugins: ['core/watch', 'agent/subagents'] },
  )
  box = await startSand([{ id: 'child', models: ['m'], replies: [delegate({ pc: 'home', folder: tmpdir() }), said('Started it.'), said('Noted.')], api: 'anthropic' }], {
    plugins: ['core/watch', 'agent/subagents'],
  })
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
