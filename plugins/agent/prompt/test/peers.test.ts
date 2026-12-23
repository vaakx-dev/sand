import { agentCreate } from '@sand/agents/contract'
import { startSand } from '@sand/harness'
import { context } from '@sand/prompt/contract'
import { expect, test } from 'bun:test'

async function start() {
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ type: 'hold' }]] }], { plugins: ['core/agents'] })
  const builder = sand.app.get(context)!
  const system = (id: string) => builder.system(sand.sessions.require(id), 'fake/m')
  return { sand, system }
}

test('folder peers are ordered by name and id and stay stable while a peer works', async () => {
  const { sand, system } = await start()
  try {
    const group = 'Team'
    const alpha = await sand.ask(agentCreate, { role: 'bot', name: 'Alpha', group })
    const gamma = await sand.ask(agentCreate, { role: 'bot', name: 'Gamma', group, cwd: sand.home, model: 'fake/m' })
    const first = await sand.ask(agentCreate, { role: 'bot', name: 'Beta', group })
    const second = await sand.ask(agentCreate, { role: 'bot', name: 'Beta', group })
    await sand.ask(agentCreate, { role: 'bot', name: 'Delta', group: 'Elsewhere' })
    await sand.ask(agentCreate, { role: 'thread', name: 'Scratch', group })
    const before = await system(alpha.id)
    const [note, peers] = before.split('# Bots in your folder (Team)\n\n')[1]!.split('\n\n')
    expect(note).toContain('agent_send')
    expect(peers?.split('\n')).toEqual([
      ...[first.id, second.id].sort().map(id => `- Beta (${id})`),
      `- Gamma (${gamma.id}) — ${gamma.cwd}`,
    ])
    await sand.agents.send(gamma.id, 'Start work', { from: alpha.id })
    expect(sand.agents.get(gamma.id)?.status).toBe('working')
    expect(await system(alpha.id)).toBe(before)
  } finally {
    await sand.stop()
  }
})

test('only grouped bots with a bot peer get a directory', async () => {
  const { sand, system } = await start()
  try {
    const group = 'Team'
    const solo = await sand.ask(agentCreate, { role: 'bot', name: 'Solo', group })
    const thread = await sand.ask(agentCreate, { role: 'thread', name: 'Scratch', group })
    const sub = await sand.ask(agentCreate, { role: 'sub', name: 'Worker', group, parent: solo.id })
    const ungrouped = await sand.ask(agentCreate, { role: 'bot', name: 'Alpha' })
    await sand.ask(agentCreate, { role: 'bot', name: 'Beta' })
    for (const agent of [solo, thread, sub, ungrouped]) {
      expect(await system(agent.id)).not.toContain('# Bots in your folder')
    }
  } finally {
    await sand.stop()
  }
})
