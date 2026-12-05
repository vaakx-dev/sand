import { describe, expect, test } from 'bun:test'
import type { Session } from '@sand/chats/contract'
import type { Moment } from '@sand/devices-notify/contract'
import type { ProjectAgent, ProjectAgentSummary } from '@sand/projects/contract'
import type { Fire, Schedule } from '@sand/schedules/contract'
import type { SendResult, TurnInfo, Turns } from '@sand/turns-contract/contract'
import type { Checked } from '../src/check'
import { fireProjectRoutine } from '../src/fire'
import { OWNER } from '../src/routines'

const makeAgent = (overrides: Partial<ProjectAgent> & Pick<ProjectAgent, 'id' | 'role' | 'name'>): ProjectAgent => ({
  projectId: 'proj-a',
  domain: '',
  paused: false,
  caps: {},
  created: 1,
  updated: 1,
  ...overrides,
})

const makeSummary = (agent: ProjectAgent, overrides: Partial<ProjectAgentSummary> = {}): ProjectAgentSummary => ({
  ...agent,
  status: 'idle',
  spent: 0,
  workers: 0,
  ...overrides,
})

const makeSchedule = (agentId: string, overrides: Partial<Schedule> = {}): Schedule => ({
  id: 'sched-1',
  owner: OWNER,
  subject: agentId,
  when: { kind: 'cron', cron: '0 9 * * *', zone: 'UTC' },
  missed: 'run',
  data: { name: 'Daily triage', instructions: 'Check open issues' },
  paused: false,
  created: 1,
  ...overrides,
})

const makeFire = (overrides: Partial<Fire> = {}): Fire => ({
  key: 'fire-1',
  due: 1000,
  late: false,
  final: true,
  ...overrides,
})

const runFire = async (options: {
  agent: ProjectAgent
  summary?: ProjectAgentSummary
  turn: TurnInfo
  checkResult?: Checked
  schedule?: Schedule
  fire?: Fire
}) => {
  const notices: Array<{ agentId: string; moment: Moment }> = []
  const sent: Array<{ sessionId: string; prompt: string }> = []

  const turns = {
    send: async (session: Session, input: { prompt: string }): Promise<SendResult> => {
      sent.push({ sessionId: session.id, prompt: input.prompt })
      return { disposition: 'started', turn: 'turn-1' }
    },
    follow: async () => options.turn,
  } as unknown as Turns

  const handler = fireProjectRoutine({
    turns,
    chat: id => ({ id, owner: 'project' }) as unknown as Session,
    agent: id => (id === options.agent.id ? options.agent : undefined),
    summary: id => (id === options.agent.id ? (options.summary ?? makeSummary(options.agent)) : undefined),
    job: () => undefined,
    check: async () => options.checkResult ?? { kind: 'found', output: 'ok' },
    lastSaid: () => 'All clear',
    tell: (agentId, moment) => notices.push({ agentId, moment }),
  })

  const result = await handler(
    options.schedule ?? makeSchedule(options.agent.id),
    options.fire ?? makeFire(),
    new AbortController().signal,
  )
  return { result, notices, sent }
}

describe('project-routines firing', () => {
  test('suppresses normal routine notifications for Team Leads but notifies for Project Leads', async () => {
    const team = makeAgent({ id: 'team-1', role: 'team', parentId: 'lead-1', name: 'Backend Team' })
    const teamRun = await runFire({ agent: team, turn: { id: 'turn-1', status: 'completed' } as TurnInfo })
    expect(teamRun.sent).toHaveLength(1)
    expect(teamRun.notices).toHaveLength(0)

    const lead = makeAgent({ id: 'lead-1', role: 'lead', name: 'Alpha Lead' })
    const leadRun = await runFire({ agent: lead, turn: { id: 'turn-1', status: 'completed' } as TurnInfo })
    expect(leadRun.sent).toHaveLength(1)
    expect(leadRun.notices).toEqual([{ agentId: 'lead-1', moment: { kind: 'routine', title: 'Daily triage', text: 'All clear' } }])
  })

  test('escalates failed routine turns for Team Leads on final attempt', async () => {
    const team = makeAgent({ id: 'team-1', role: 'team', parentId: 'lead-1', name: 'Backend Team' })
    const notices: Array<{ agentId: string; moment: Moment }> = []

    const turns = {
      send: async (): Promise<SendResult> => ({ disposition: 'started', turn: 'turn-1' }),
      follow: async () => ({ id: 'turn-1', status: 'failed', error: 'Build script crashed' }) as TurnInfo,
    } as unknown as Turns

    const handler = fireProjectRoutine({
      turns,
      chat: id => ({ id, owner: 'project' }) as unknown as Session,
      agent: () => team,
      summary: () => makeSummary(team),
      job: () => undefined,
      check: async () => ({ kind: 'found', output: 'ok' }),
      lastSaid: () => '',
      tell: (agentId, moment) => notices.push({ agentId, moment }),
    })

    await expect(handler(makeSchedule(team.id), makeFire({ final: true }), new AbortController().signal)).rejects.toThrow(
      'Build script crashed',
    )
    expect(notices).toEqual([
      { agentId: 'team-1', moment: { kind: 'failed', title: 'Daily triage', text: 'Build script crashed' } },
    ])
  })

  test('skips when agent is paused or pre-flight check is quiet, and throws when at limit', async () => {
    const pausedTeam = makeAgent({ id: 'team-1', role: 'team', name: 'Backend Team', paused: true })
    const pausedRun = await runFire({ agent: pausedTeam, turn: { id: 'turn-1', status: 'completed' } as TurnInfo })
    expect(pausedRun.result).toEqual({ skipped: 'Backend Team is paused' })
    expect(pausedRun.sent).toHaveLength(0)

    const activeLead = makeAgent({ id: 'lead-1', role: 'lead', name: 'Alpha Lead' })
    const quietSchedule = makeSchedule(activeLead.id, {
      data: { name: 'Check PRs', instructions: 'Review PRs', check: 'echo' },
    })
    const quietRun = await runFire({
      agent: activeLead,
      schedule: quietSchedule,
      checkResult: { kind: 'quiet', reason: 'The check found nothing' },
      turn: { id: 'turn-1', status: 'completed' } as TurnInfo,
    })
    expect(quietRun.result).toEqual({ skipped: 'The check found nothing' })
    expect(quietRun.sent).toHaveLength(0)

    const limitedSummary = makeSummary(activeLead, { hold: 'limit' })
    await expect(
      runFire({ agent: activeLead, summary: limitedSummary, turn: { id: 'turn-1', status: 'completed' } as TurnInfo }),
    ).rejects.toThrow('Alpha Lead is at its limit')
  })
})
