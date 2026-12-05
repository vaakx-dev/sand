import type { Conversation } from '@sand/engine/contract'
import { startSand, type Sand } from '@sand/harness'
import { projectAgents } from '@sand/projects/contract'
import { findName, type Need, tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { z } from 'zod'

let sand: Sand | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
})

const start = async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins: ['projects/projects'] })
  return sand
}

const makeConversation = (id: string, owner: Conversation['owner']): Conversation => ({
  id,
  owner,
  cwd: '.',
  append() {
    throw new Error('unused')
  },
  path: () => [],
  entries: () => [],
})

const runContext = (conversation: Conversation) => ({
  cwd: '.',
  signal: new AbortController().signal,
  messaged: new AbortController().signal,
  conversation,
  turn: 'turn-1',
  progress() {},
  wait: () => () => {},
})

const callOf = (name: string, input: Record<string, unknown> = {}) => ({
  type: 'tool_call' as const,
  id: `call-${name}`,
  name,
  input,
})

test('Project Leads and Team Leads are structurally blocked from edit, write, shell, powershell, run_background, and computer tools across specs, find_tools, and run', async () => {
  const { app } = await start()
  const catalog = app.get(tools)!
  const service = app.get(projectAgents)!
  const ran: string[] = []

  catalog.group({ name: 'computer', label: 'Computer', summary: 'desktop tools', load: 'on-demand' })
  catalog.group({ name: 'extra', label: 'Extra', summary: 'extra tools', load: 'on-demand' })

  const registerTool = (name: string, options: { group?: string; needs?: Need[] } = {}) =>
    catalog.register({
      name,
      description: `${name} tool`,
      group: options.group,
      needs: options.needs,
      input: z.object({}),
      run() {
        ran.push(name)
        return `ran:${name}`
      },
    })

  const blocked = ['edit', 'write', 'shell', 'powershell', 'run_background']
  for (const name of blocked) registerTool(name)
  registerTool('computer_click', { group: 'computer' })
  registerTool('screen_grab', { group: 'extra', needs: ['computer'] })
  registerTool('read', { group: 'extra' })

  const lead = service.ensureLead('proj-policy')
  const team = service.createTeam({ projectId: 'proj-policy', name: 'Backend' })

  const leadConv = makeConversation(lead.id, 'project')
  const teamConv = makeConversation(team.id, 'project')
  const threadConv = makeConversation('thread-1', 'thread')

  for (const conv of [leadConv, teamConv]) {
    const specNames = catalog.specs([], conv).map(spec => spec.name)
    for (const name of [...blocked, 'computer_click', 'screen_grab']) {
      expect(specNames).not.toContain(name)
      const result = await catalog.run(callOf(name), runContext(conv))
      expect(result.isError).toBe(true)
    }

    const found = await catalog.run(callOf(findName, { query: 'computer' }), runContext(conv))
    const text = found.content.map(block => (block.type === 'text' ? block.text : '')).join('\n')
    expect(text).not.toContain('computer_click:')
    expect(text).not.toContain('screen_grab:')

    const readResult = await catalog.run(callOf('read'), runContext(conv))
    expect(readResult.isError).toBeUndefined()
  }

  const threadSpecNames = catalog.specs([], threadConv).map(spec => spec.name)
  expect(threadSpecNames).toContain('edit')
  expect(threadSpecNames).toContain('shell')
  expect(ran).toEqual(['read', 'read'])
})

test('Project Lead and Team Lead get role-specific blocked tools and always-loaded defaults', async () => {
  const { app } = await start()
  const catalog = app.get(tools)!
  const service = app.get(projectAgents)!

  catalog.group({ name: 'projects-tools', label: 'Project tools', summary: 'project coordination', load: 'on-demand' })

  const allRoleTools = [
    'team_create',
    'team_update',
    'team_remove',
    'team_list',
    'team_send',
    'team_ask',
    'lead_report',
    'lead_ask',
    'project_reply',
    'agent',
    'answer_agent',
    'thread_start',
  ]

  for (const name of allRoleTools) {
    catalog.register({
      name,
      group: 'projects-tools',
      description: `${name} tool`,
      input: z.object({}),
      run: () => name,
    })
  }

  const lead = service.ensureLead('proj-roles')
  const team = service.createTeam({ projectId: 'proj-roles', name: 'Frontend' })
  const leadConv = makeConversation(lead.id, 'project')
  const teamConv = makeConversation(team.id, 'project')

  const leadSpecs = catalog.specs([], leadConv)
  const leadAlways = leadSpecs.filter(spec => !spec.deferred).map(spec => spec.name)
  for (const name of ['team_create', 'team_update', 'team_remove', 'team_list', 'team_send', 'team_ask', 'project_reply']) {
    expect(leadAlways).toContain(name)
  }
  for (const name of ['agent', 'lead_report', 'lead_ask']) {
    expect(leadSpecs.map(spec => spec.name)).not.toContain(name)
    expect((await catalog.run(callOf(name), runContext(leadConv))).isError).toBe(true)
  }

  const teamSpecs = catalog.specs([], teamConv)
  const teamAlways = teamSpecs.filter(spec => !spec.deferred).map(spec => spec.name)
  for (const name of ['lead_report', 'lead_ask', 'project_reply', 'agent', 'answer_agent']) {
    expect(teamAlways).toContain(name)
  }
  for (const name of ['team_create', 'team_update', 'team_remove', 'team_list', 'team_send', 'team_ask', 'thread_start']) {
    expect(teamSpecs.map(spec => spec.name)).not.toContain(name)
    expect((await catalog.run(callOf(name), runContext(teamConv))).isError).toBe(true)
  }
})
