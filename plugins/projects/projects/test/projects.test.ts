import type { UsageRecord } from '@sand/accounts/contract'
import { startSand, type Sand } from '@sand/harness'
import { messageOut, orchestrator, reachRefusal, startRefusal } from '@sand/orchestrator/contract'
import {
  projectAgentRemove,
  projectAgents,
  projectAgentsList,
  projectAgentUpdate,
  projectJobCreate,
  projectJobRemove,
  projectJobsList,
  projectJobUpdate,
  projectLeadOpen,
  projectTeamCreate,
} from '@sand/projects/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
})

const start = async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [], api: 'anthropic', price: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }], {
    plugins: ['projects/projects'],
  })
  return sand
}

test('auto-ready Project Lead opens lazily with a project session, and Team Lead lifecycle cascades on lead removal', async () => {
  const { ask, sessions, app } = await start()
  const service = app.get(projectAgents)!

  expect(service.leadOf('proj-alpha')).toBeUndefined()

  const opened = await ask(projectLeadOpen, { projectId: 'proj-alpha' })
  expect(opened.lead).toMatchObject({ projectId: 'proj-alpha', role: 'lead', paused: false, status: 'idle', spent: 0, workers: 0 })
  expect(opened.teams).toEqual([])
  expect(sessions.open(opened.lead.id)).toMatchObject({ kind: 'project', owner: 'project', project: 'proj-alpha' })

  const reopened = await ask(projectLeadOpen, { projectId: 'proj-alpha' })
  expect(reopened.lead.id).toBe(opened.lead.id)

  const { agent: apiTeam } = await ask(projectTeamCreate, { projectId: 'proj-alpha', name: 'API', domain: 'HTTP routes', budget: 25 })
  const { agent: uiTeam } = await ask(projectTeamCreate, { projectId: 'proj-alpha', name: 'UI', domain: 'Web views' })
  expect(apiTeam).toMatchObject({ projectId: 'proj-alpha', role: 'team', parentId: opened.lead.id, name: 'API', domain: 'HTTP routes', budget: 25 })
  expect(sessions.open(apiTeam.id)).toMatchObject({ kind: 'project', owner: 'project', project: 'proj-alpha' })

  const listed = await ask(projectAgentsList, { projectId: 'proj-alpha' })
  expect(listed.agents.map(agent => agent.id)).toEqual([opened.lead.id, apiTeam.id, uiTeam.id])

  const { agent: updated } = await ask(projectAgentUpdate, { id: apiTeam.id, name: 'Backend', budget: null, caps: { turnsPerHour: 10 } })
  expect(updated).toMatchObject({ name: 'Backend', caps: { turnsPerHour: 10 } })
  expect(updated.budget).toBeUndefined()

  const { job } = await ask(projectJobCreate, { agentId: apiTeam.id, title: 'Audit endpoints', goal: 'Check auth' })
  expect((await ask(projectJobsList, { agentId: apiTeam.id })).jobs).toEqual([job])
  const { job: finished } = await ask(projectJobUpdate, { id: job.id, done: true, paused: true })
  expect(finished).toMatchObject({ done: true, paused: true })
  expect(await ask(projectJobRemove, { id: job.id })).toEqual({ removed: true })
  expect((await ask(projectJobsList, { agentId: apiTeam.id })).jobs).toEqual([])

  expect(await ask(projectAgentRemove, { id: uiTeam.id })).toEqual({ removed: true })
  expect(sessions.open(uiTeam.id)).toBeUndefined()
  expect(service.teamsOf('proj-alpha').map(team => team.id)).toEqual([apiTeam.id])

  expect(await ask(projectAgentRemove, { id: opened.lead.id })).toEqual({ removed: true })
  expect(service.list('proj-alpha')).toEqual([])
  expect(sessions.open(opened.lead.id)).toBeUndefined()
  expect(sessions.open(apiTeam.id)).toBeUndefined()
  expect(await ask(projectAgentRemove, { id: opened.lead.id })).toEqual({ removed: false })
})

test('hierarchy and tree-only reach enforce User <-> Lead <-> Team <-> Worker and block sideways or cross-project messaging', async () => {
  const { app, sessions } = await start()
  const service = app.get(projectAgents)!
  const orch = app.get(orchestrator)!

  const leadA = service.ensureLead('proj-a')
  const teamA1 = service.createTeam({ projectId: 'proj-a', name: 'Team 1' })
  const teamA2 = service.createTeam({ projectId: 'proj-a', name: 'Team 2' })
  const leadB = service.ensureLead('proj-b')
  const teamB1 = service.createTeam({ projectId: 'proj-b', name: 'Other Team' })

  expect(orch.parentOf({ owner: 'project', id: leadA.id })).toBeUndefined()
  expect(orch.parentOf({ owner: 'project', id: teamA1.id })).toEqual({ owner: 'project', id: leadA.id })
  expect(orch.hasChildren({ owner: 'project', id: leadA.id })).toBe(true)
  expect(orch.hasChildren({ owner: 'project', id: teamA1.id })).toBe(false)
  expect(orch.actingOf({ owner: 'project', id: teamA1.id })).toEqual({ owner: 'project', id: teamA1.id })

  const worker = sessions.agent({ parent: teamA1.id, cwd: '.', title: 'Worker 1' })
  const outside = sessions.thread('.')
  expect(orch.actingOf({ owner: 'thread', id: worker.id })).toEqual({ owner: 'project', id: teamA1.id })

  expect(service.canMessage(leadA.id, teamA1.id)).toBeUndefined()
  expect(service.canMessage(teamA1.id, leadA.id)).toBeUndefined()
  expect(service.canMessage(teamA1.id, teamA2.id)).toBeDefined()
  expect(service.canMessage(leadA.id, leadB.id)).toBeDefined()
  expect(service.canMessage(teamA1.id, teamB1.id)).toBeDefined()

  expect(await app.bail(startRefusal, { owner: 'project', id: leadA.id })).toBeUndefined()
  expect(await app.bail(startRefusal, { owner: 'project', id: teamA1.id })).toBeDefined()

  expect(await app.bail(reachRefusal, { owner: 'project', id: leadA.id }, teamA1.id)).toBeUndefined()
  expect(await app.bail(reachRefusal, { owner: 'project', id: teamA1.id }, leadA.id)).toBeUndefined()
  expect(await app.bail(reachRefusal, { owner: 'project', id: teamA1.id }, worker.id)).toBeUndefined()
  expect(await app.bail(reachRefusal, { owner: 'thread', id: worker.id }, teamA1.id)).toBeUndefined()

  expect(await app.bail(reachRefusal, { owner: 'project', id: teamA1.id }, teamA2.id)).toBeDefined()
  expect(await app.bail(reachRefusal, { owner: 'project', id: teamA2.id }, worker.id)).toBeDefined()
  expect(await app.bail(reachRefusal, { owner: 'project', id: leadA.id }, worker.id)).toBeDefined()
  expect(await app.bail(reachRefusal, { owner: 'thread', id: worker.id }, leadA.id)).toBeDefined()
  expect(await app.bail(reachRefusal, { owner: 'project', id: leadA.id }, leadB.id)).toBeDefined()
  expect(await app.bail(reachRefusal, { owner: 'project', id: teamA1.id }, outside.id)).toBeDefined()
  expect(await app.bail(reachRefusal, { owner: 'thread', id: outside.id }, teamA1.id)).toBeDefined()
  expect(await app.bail(reachRefusal, { owner: 'thread', id: outside.id }, leadA.id)).toBeDefined()
  expect(await app.bail(reachRefusal, { owner: 'thread', id: outside.id }, worker.id)).toBeDefined()

  const refused = await app.waterfall(messageOut, { kind: 'send', prompt: 'hi' }, { owner: 'project', id: teamA1.id }, teamA2.id)
  expect(refused.kind).toBe('refused')
  const allowed = await app.waterfall(messageOut, { kind: 'send', prompt: 'hi' }, { owner: 'project', id: leadA.id }, teamA1.id)
  expect(allowed.kind).toBe('send')

  service.update(leadA.id, { paused: true })
  expect(await app.bail(startRefusal, { owner: 'project', id: leadA.id })).toBeDefined()
})

test('rolled-up metering sums Team Lead and worker spend into Project Lead and cascades parent pause and budget holds', async () => {
  const { app, sessions } = await start()
  const service = app.get(projectAgents)!

  const lead = service.ensureLead('proj-meter')
  const team = service.createTeam({ projectId: 'proj-meter', name: 'Core' })
  const worker = sessions.agent({ parent: team.id, cwd: '.', title: 'Worker' })

  service.update(lead.id, { budget: 10 })

  const usage = (dollars: number): UsageRecord => ({
    id: Bun.randomUUIDv7(),
    model: 'fake/m',
    source: 'fake',
    billing: 'api',
    usage: { input: dollars * 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 },
  })

  sessions.require(team.id).append('usage', usage(2), { turn: 'turn-team' })
  worker.append('usage', usage(3), { turn: 'turn-worker' })

  expect(service.summary(team.id)?.spent).toBeCloseTo(5, 5)
  expect(service.summary(lead.id)?.spent).toBeCloseTo(5, 5)
  expect(service.held(lead.id)).toBe(false)
  expect(service.held(team.id)).toBe(false)

  service.update(lead.id, { paused: true })
  expect(service.summary(lead.id)?.status).toBe('paused')
  expect(service.summary(team.id)?.status).toBe('paused')
  expect(service.held(lead.id)).toBe(true)
  expect(service.held(team.id)).toBe(true)

  service.update(lead.id, { paused: false })
  expect(service.held(team.id)).toBe(false)

  worker.append('usage', usage(6), { turn: 'turn-over' })
  expect(service.summary(lead.id)?.spent).toBeCloseTo(11, 5)
  expect(service.summary(lead.id)?.status).toBe('limited')
  expect(service.summary(team.id)?.status).toBe('limited')
  expect(service.held(lead.id)).toBe(true)
  expect(service.held(team.id)).toBe(true)
})
