import { startSand, type Sand } from '@sand/harness'
import type { Reply, Source } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { promptSections } from '@sand/prompt/contract'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { planEdit, planLimit, planRead } from '../src/contract'

let sand: Sand

let home: string | undefined

afterEach(async () => {
  await sand.stop()
  if (home) await rm(home, { recursive: true, force: true })
  home = undefined
})

const said = (text: string): Reply => [{ type: 'text', text }]

const api = (replies: Reply[]): Source => ({ id: 'fake', api: 'anthropic', models: ['m'], replies })

const start = (replies: Reply[] = []) => startSand([api(replies)], { home, plugins: ['core/agents', 'agent/plan'] })

test('every agent role reads and writes its own plan with no agent argument and persists to agents/<id>/plan.md', async () => {
  sand = await start([
    [{ type: 'call', name: 'plan', input: { action: 'write', text: '# Bot Plan\n\n- [ ] Ship v1\n- [ ] Write docs' } }],
    [{ type: 'call', name: 'plan', input: { action: 'read' } }],
    said('Plan saved and verified.'),
    [{ type: 'call', name: 'plan', input: { action: 'write', text: 'Subagent notes' } }],
    said('Subagent saved.'),
  ])

  const bot = sand.agent({ role: 'bot', name: 'Core', model: 'fake/m' })
  const sub = sand.agent({ role: 'sub', parent: bot.id, name: 'Builder', model: 'fake/m' })

  await sand.turns.run(sand.sessions.require(bot.id), 'Set up your plan')
  await sand.turns.run(sand.sessions.require(sub.id), 'Track your work')

  const botPlan = await sand.ask(planRead, { agent: bot.id })
  const subPlan = await sand.ask(planRead, { agent: sub.id })

  expect(botPlan).toBe('# Bot Plan\n\n- [ ] Ship v1\n- [ ] Write docs')
  expect(subPlan).toBe('Subagent notes')
  expect(await Bun.file(join(sand.home, 'agents', bot.id, 'plan.md')).text()).toBe(botPlan)
  expect(await Bun.file(join(sand.home, 'agents', sub.id, 'plan.md')).text()).toBe(subPlan)
})

test('targeted edits apply in order and roll back completely when any edit fails', async () => {
  sand = await start()
  const bot = sand.agent({ role: 'bot', name: 'Ops', model: 'fake/m' })

  await sand.ask(planEdit, { agent: bot.id, text: '- [ ] Task A\n- [ ] Task B\n- [ ] Task A again' })

  await expect(
    sand.ask(planEdit, {
      agent: bot.id,
      edits: [
        { old_string: 'Task B', new_string: 'Task B done' },
        { old_string: 'Task A', new_string: 'ambiguous' },
      ],
    }),
  ).rejects.toThrow(/matches 2 times/)

  expect(await sand.ask(planRead, { agent: bot.id })).toBe('- [ ] Task A\n- [ ] Task B\n- [ ] Task A again')

  await sand.ask(planEdit, {
    agent: bot.id,
    edits: [
      { old_string: '- [ ] Task B', new_string: '- [x] Task B' },
      { old_string: '- [ ] Task A again', new_string: '' },
    ],
  })

  expect(await sand.ask(planRead, { agent: bot.id })).toBe('- [ ] Task A\n- [x] Task B\n')
})

test('an agent can read another agent plan explicitly by id via the plan tool', async () => {
  const targetId = '11111111-1111-4111-8111-111111111111'
  sand = await start([
    [{ type: 'call', name: 'plan', input: { action: 'read', agent: targetId } }],
    said('Read sibling plan.'),
  ])
  sand.agent({ id: targetId, role: 'bot', name: 'Target', model: 'fake/m' })
  const reader = sand.agent({ role: 'thread', name: 'Reader', model: 'fake/m' })
  await sand.ask(planEdit, { agent: targetId, text: 'Target roadmap' })

  await sand.turns.run(sand.sessions.require(reader.id), 'Check target plan')

  const [, afterTool] = sand.requests('fake').map(body => JSON.parse(body) as { messages: { content: { type: string; content?: { text: string }[] }[] }[] })
  const toolResult = afterTool!.messages.at(-1)!.content[0]!
  expect(toolResult.type).toBe('tool_result')
  expect(toolResult.content![0]!.text).toBe('Target roadmap')
  await expect(sand.ask(planRead, { agent: 'missing-agent' })).rejects.toThrow(/No agent missing-agent/)
})

test('external edits rebrief the agent on its next turn', async () => {
  sand = await start([said('Initial turn.'), said('Saw updated plan.')])
  const agent = sand.agent({ role: 'bot', name: 'Lead', model: 'fake/m' })
  const chat = sand.sessions.require(agent.id)

  await sand.turns.run(chat, 'Start')
  await sand.ask(planEdit, { agent: agent.id, text: 'User updated roadmap' })
  await sand.turns.run(chat, 'Next')

  const requests = sand.requests('fake').map(body => JSON.parse(body) as { system: { text: string }[] })
  expect(requests).toHaveLength(2)
  expect(requests[0]!.system[0]!.text).toContain('Your plan is empty so far.')
  expect(requests[1]!.system[0]!.text).toContain('<plan>\nUser updated roadmap\n</plan>')
})

test('restarting with an empty plan keeps the existing brief until an external edit', async () => {
  home = await mkdtemp(join(tmpdir(), 'sand-plan-'))
  sand = await start([said('Ready.')])
  const agent = sand.agent({ role: 'bot', name: 'Lead', model: 'fake/m' })
  await sand.turns.run(sand.sessions.require(agent.id), 'Start')
  await sand.stop()

  sand = await start([said('Continued.'), said('Updated.')])
  sand.app.on(promptSections, sections => [...sections, 'New brief'])
  const chat = sand.sessions.require(agent.id)
  await sand.turns.run(chat, 'Continue')
  await Bun.write(join(home, 'agents', agent.id, 'plan.md'), 'External update')
  await sand.turns.run(chat, 'Check again')
  const [continued, updated] = sand.requests('fake').map(body => JSON.parse(body).system[0].text)
  expect(continued).not.toContain('New brief')
  expect(updated).toContain('External update')
  expect(updated).toContain('New brief')
})

test('plan writes reject text exceeding planLimit', async () => {
  sand = await start()
  const bot = sand.agent({ role: 'bot', name: 'LimitBot', model: 'fake/m' })

  await expect(sand.ask(planEdit, { agent: bot.id, text: 'x'.repeat(planLimit + 1) })).rejects.toThrow(/limit is/)
})
