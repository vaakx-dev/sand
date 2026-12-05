import { describe, expect, test } from 'bun:test'
import type { Session } from '@sand/chats/contract'
import type { Conversation } from '@sand/engine/contract'
import type { Ask, ProjectAsks } from '@sand/project-asks/contract'
import type { ProjectAgent, ProjectAgents, ProjectAgentSummary } from '@sand/projects/contract'
import type { Tool, ToolContext, Tools } from '@sand/tools/contract'
import type { SendResult, Turns } from '@sand/turns-contract/contract'
import { offerProjectTools } from '../src/tools'

const makeAgent = (overrides: Partial<ProjectAgent> & Pick<ProjectAgent, 'id' | 'projectId' | 'role' | 'name'>): ProjectAgent => ({
  domain: '',
  paused: false,
  caps: {},
  created: 1,
  updated: 1,
  ...overrides,
})

const makeSummary = (agent: ProjectAgent): ProjectAgentSummary => ({
  ...agent,
  status: 'idle',
  spent: 0,
  workers: 0,
})

const conversationFor = (owner: Conversation['owner'], id: string): Conversation =>
  ({ owner, id }) as unknown as Conversation

const contextFor = (conversation: Conversation): ToolContext =>
  ({ conversation, cwd: '/tmp/project' }) as unknown as ToolContext

const setup = () => {
  const registered = new Map<string, Tool>()
  const tools = {
    group: () => () => {},
    register: (tool: Tool) => {
      registered.set(tool.name, tool)
      return () => void registered.delete(tool.name)
    },
  } as unknown as Tools

  const lead = makeAgent({ id: 'lead-1', projectId: 'proj-a', role: 'lead', name: 'Alpha Lead' })
  const team = makeAgent({ id: 'team-1', projectId: 'proj-a', role: 'team', parentId: 'lead-1', name: 'API Team', domain: 'src/api' })
  const otherTeam = makeAgent({ id: 'team-other', projectId: 'proj-b', role: 'team', parentId: 'lead-2', name: 'Other Team' })

  const roster = new Map<string, ProjectAgent>([
    [lead.id, lead],
    [team.id, team],
    [otherTeam.id, otherTeam],
  ])

  const sent: Array<{ sessionId: string; prompt: string; label?: string }> = []
  const askedCalls: Array<{ to: string; question: string; from: string }> = []
  const replyCalls: Array<{ ask: string; answer: string; from: string }> = []

  const agents = {
    get: (id: string) => roster.get(id),
    leadOf: (projectId: string) => [...roster.values()].find(agent => agent.projectId === projectId && agent.role === 'lead'),
    teamsOf: (projectId: string) => [...roster.values()].filter(agent => agent.projectId === projectId && agent.role === 'team'),
    summaries: (projectId?: string) =>
      [...roster.values()].filter(agent => !projectId || agent.projectId === projectId).map(makeSummary),
    createTeam: ({ projectId, name, domain = '', budget, caps }: Parameters<ProjectAgents['createTeam']>[0]) => {
      const created = makeAgent({ id: `team-${roster.size + 1}`, projectId, role: 'team', parentId: lead.id, name, domain, budget, caps: caps ?? {} })
      roster.set(created.id, created)
      return created
    },
    update: (id: string, patch: Parameters<ProjectAgents['update']>[1]) => {
      const current = roster.get(id)!
      const next: ProjectAgent = {
        ...current,
        ...(patch.name !== undefined && { name: patch.name }),
        ...(patch.domain !== undefined && { domain: patch.domain }),
        ...(patch.paused !== undefined && { paused: patch.paused }),
      }
      roster.set(id, next)
      return next
    },
    remove: async (id: string) => roster.delete(id),
    canMessage: (fromId: string, toId: string) => {
      const from = roster.get(fromId)
      const to = roster.get(toId)
      if (!from || !to) return 'Unknown agent'
      if (from.projectId !== to.projectId) return 'Cross-project messaging is not allowed'
      return undefined
    },
    sessionOf: (id: string) => ({ id, owner: 'project' }) as unknown as Session,
  } as unknown as ProjectAgents

  const asks: ProjectAsks = {
    ask: async ({ to, question }, actor) => {
      askedCalls.push({ to, question, from: actor?.id ?? '' })
      return { id: 'ask-1', trace: 't1', hop: 1, asker: actor?.id ?? '', sender: actor?.id ?? '', target: to, question, context: '', status: 'open', created: 1, expires: 2 } satisfies Ask
    },
    reply: async ({ ask, answer }, actor) => {
      replyCalls.push({ ask, answer, from: actor?.id ?? '' })
      return { id: ask, trace: 't1', hop: 1, asker: 'lead-1', sender: 'lead-1', target: actor?.id ?? '', question: 'q', context: '', status: 'answered', answer, created: 1, expires: 2 } satisfies Ask
    },
  }

  const turns = {
    send: async (session: Session, input: { prompt: string; label?: string }): Promise<SendResult> => {
      sent.push({ sessionId: session.id, prompt: input.prompt, label: input.label })
      return { disposition: 'started', turn: 'turn-1' }
    },
  } as unknown as Turns

  offerProjectTools(tools, { agents, asks, turns })

  const activeNames = (conversation: Conversation) =>
    [...registered.values()].filter(tool => tool.active?.(conversation) ?? true).map(tool => tool.name).sort()

  return { registered, activeNames, sent, askedCalls, replyCalls }
}

describe('project-mcp tools', () => {
  test('scopes tools strictly by project role', () => {
    const env = setup()

    expect(env.activeNames(conversationFor('project', 'lead-1'))).toEqual([
      'project_reply',
      'team_ask',
      'team_create',
      'team_list',
      'team_remove',
      'team_send',
      'team_update',
    ])
    expect(env.activeNames(conversationFor('project', 'team-1'))).toEqual(['lead_ask', 'lead_report', 'project_reply'])
    expect(env.activeNames(conversationFor('thread', 'thread-1'))).toEqual([])
    expect(env.activeNames(conversationFor('bot', 'bot-1'))).toEqual([])
  })

  test('Project Lead creates, updates, lists, sends to, and removes owned teams, rejecting foreign teams', async () => {
    const env = setup()
    const leadCtx = contextFor(conversationFor('project', 'lead-1'))

    const createdText = await env.registered.get('team_create')!.run({ name: 'UI Team', domain: 'src/ui' }, leadCtx)
    expect(createdText).toContain('Created Team Lead')
    expect(createdText).toContain('UI Team')

    const listed = await env.registered.get('team_list')!.run({}, leadCtx)
    expect(listed).toContain('API Team')
    expect(listed).toContain('UI Team')
    expect(listed).not.toContain('Other Team')

    expect(() => env.registered.get('team_update')!.run({ team: 'team-other', paused: true }, leadCtx)).toThrow(
      'No Team Lead team-other in this project',
    )

    const sentText = await env.registered.get('team_send')!.run({ team: 'team-1', prompt: 'Ship the schema migration' }, leadCtx)
    expect(sentText).toContain('Sent to API Team')
    expect(env.sent).toHaveLength(1)
    expect(env.sent[0]!.sessionId).toBe('team-1')

    const removed = await env.registered.get('team_remove')!.run({ team: 'team-1' }, leadCtx)
    expect(removed).toContain('Removed Team Lead')
    expect(removed).toContain('API Team')
  })

  test('Team Lead reports and asks Project Lead, and both roles answer via project_reply', async () => {
    const env = setup()
    const teamCtx = contextFor(conversationFor('project', 'team-1'))
    const leadCtx = contextFor(conversationFor('project', 'lead-1'))

    const reportText = await env.registered
      .get('lead_report')!
      .run({ summary: 'Migration ready for review', status: 'done', details: 'All 12 tests pass' }, teamCtx)
    expect(reportText).toContain('Reported to Alpha Lead')
    expect(env.sent[0]!.sessionId).toBe('lead-1')
    expect(env.sent[0]!.prompt).toContain('Migration ready for review')

    const askText = await env.registered.get('lead_ask')!.run({ question: 'Keep legacy endpoint?' }, teamCtx)
    expect(askText).toContain('Asked Alpha Lead (ask ask-1)')
    expect(env.askedCalls).toEqual([{ to: 'lead-1', question: 'Keep legacy endpoint?', from: 'team-1' }])

    const replyText = await env.registered.get('project_reply')!.run({ ask: 'ask-1', answer: 'Yes, until v2.' }, leadCtx)
    expect(replyText).toBe('Answered ask ask-1.')
    expect(env.replyCalls).toEqual([{ ask: 'ask-1', answer: 'Yes, until v2.', from: 'lead-1' }])
  })
})
