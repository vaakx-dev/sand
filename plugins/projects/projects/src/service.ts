import type { LLM } from '@sand/accounts/contract'
import { type Entry, type Session, sessionEntry, type Sessions } from '@sand/chats/contract'
import type { Ledger } from '@sand/ledger/contract'
import { type CapOverrides, type Caps, createBills, createSpend, type MeteredEntity, stopsWork } from '@sand/metering'
import type { ModelSettings } from '@sand/model/contract'
import { type Orchestrator, workingChange } from '@sand/orchestrator/contract'
import type { ProjectFiles } from '@sand/project/contract'
import { turnChange, type TurnInfo, type Turns } from '@sand/turns-contract/contract'
import { uuid } from '@sand/util'
import type { Context } from 'drydock'
import { join } from 'node:path'
import type {
  CreateJobInput,
  CreateTeamInput,
  ProjectAgent,
  ProjectAgentPatch,
  ProjectAgents,
  ProjectAgentStatus,
  ProjectAgentSummary,
  ProjectJob,
  ProjectJobPatch,
} from './contract'
import { messageProblem } from './reach'
import { createRecords } from './records'

interface MeteredAgent extends MeteredEntity {
  parentId?: string
}

interface ServiceOptions {
  ledger: Ledger
  home: string
  llm: LLM
  sessions: Sessions
  turns: Turns
  models: ModelSettings
  orchestrator: Orchestrator
  projectFiles(): ProjectFiles | undefined
  caps: Caps
  onAgentsChange(projectId: string): void
  onJobsChange(agentId: string): void
}

const LONGEST_TIMER_MS = 86_400_000

function meteredOf(agent: ProjectAgent): MeteredAgent {
  return {
    id: agent.id,
    name: agent.name,
    paused: agent.paused,
    budget: agent.budget ?? null,
    parentId: agent.parentId,
    ...agent.caps,
  }
}

function mergeCaps(current: CapOverrides, patch?: CapOverrides): CapOverrides {
  if (!patch) return current
  const next: CapOverrides = { ...current }
  for (const [key, value] of Object.entries(patch) as [keyof CapOverrides, number | null | undefined][]) {
    if (value === null) delete next[key]
    else if (value !== undefined) next[key] = value
  }
  return next
}

function turnStatusOf(turn: Pick<TurnInfo, 'status'> | undefined): ProjectAgentStatus {
  if (turn?.status === 'running') return 'working'
  if (turn?.status === 'waiting') return 'waiting'
  return 'idle'
}

function createProjectAgents(
  ctx: Context,
  { ledger, home, llm, sessions, turns, models, orchestrator, projectFiles, caps, onAgentsChange, onJobsChange }: ServiceOptions,
): ProjectAgents {
  const { db, tx } = ledger
  const records = createRecords(db)
  const bills = createBills(db, 'project_bills')
  const spend = createSpend<MeteredAgent>({
    bills,
    llm,
    sessions,
    turns,
    caps,
    ownerOf: place => (place.kind === 'project' ? place.id : undefined),
    parentSessionOf: place => place.parent ?? orchestrator.starterOf(place.id)?.id,
    modelOf: id => {
      const chat = sessions.open(id)
      return chat ? models.select(chat)?.model : undefined
    },
    parentOf: (entity, roster) => (entity.parentId ? roster?.get(entity.parentId) : undefined),
    childrenOf: (id, roster) => [...(roster?.values() ?? [])].filter(candidate => candidate.parentId === id),
  })

  let loaded = false
  let recheck: Timer | undefined

  const ensureLoaded = () => {
    if (loaded) return
    loaded = true
    spend.load()
    schedule()
  }

  const roster = (): ReadonlyMap<string, MeteredAgent> =>
    new Map(records.listAgents().map(agent => [agent.id, meteredOf(agent)]))

  const schedule = () => {
    clearTimeout(recheck)
    const map = roster()
    const untils = [...map.values()].flatMap(entity => {
      const limit = spend.of(entity, map).limit
      return limit ? [limit.until] : []
    })
    const next = Math.min(spend.renewsAt(), ...untils)
    recheck = setTimeout(renew, Math.min(Math.max(next - Date.now(), 0), LONGEST_TIMER_MS))
  }

  function renew() {
    spend.renew()
    const projects = new Set(records.listAgents().map(agent => agent.projectId))
    for (const projectId of projects) onAgentsChange(projectId)
    schedule()
  }

  ctx.effect(() => () => clearTimeout(recheck))

  const cwdOf = (projectId: string) =>
    projectFiles()?.copies().find(copy => copy.project === projectId)?.path ?? join(home, 'projects', projectId)

  const leadNameOf = (projectId: string) => {
    const projectName = projectFiles()?.name(projectId)
    return projectName ? `${projectName} Lead` : 'Project Lead'
  }

  const ensureSession = (agent: ProjectAgent): Session =>
    sessions.open(agent.id) ?? sessions.project(agent.id, agent.projectId, cwdOf(agent.projectId))

  const requireAgent = (id: string): ProjectAgent => {
    const agent = records.getAgent(id)
    if (!agent) throw new Error(`No project agent ${id}`)
    return agent
  }

  const summarize = (agent: ProjectAgent, map: ReadonlyMap<string, MeteredAgent>): ProjectAgentSummary => {
    const chat = sessions.open(agent.id)
    const reading = spend.of(meteredOf(agent), map)
    const status: ProjectAgentStatus =
      reading.hold === 'paused'
        ? 'paused'
        : reading.hold === 'limit'
          ? 'limited'
          : turnStatusOf(chat ? turns.current(chat) : undefined)
    return {
      ...agent,
      status,
      spent: reading.spent,
      ...(reading.limit && { limit: reading.limit }),
      ...(reading.hold && { hold: reading.hold }),
      workers: orchestrator.working(agent.id).subagents.length,
    }
  }

  const notifyProject = (agentId: string) => {
    const agent = records.getAgent(agentId)
    if (agent) onAgentsChange(agent.projectId)
  }

  const handleUsage = (entry: Entry) => {
    ensureLoaded()
    const payer = spend.add(entry)
    if (!payer) return
    notifyProject(payer)
    schedule()
  }

  ctx.on(sessionEntry, (_session, entry) => {
    if (entry.type === 'usage') handleUsage(entry)
  })
  ctx.on(turnChange, info => notifyProject(info.session))
  ctx.on(workingChange, id => notifyProject(id))

  const ensureLead = (projectId: string): ProjectAgent => {
    ensureLoaded()
    const existing = records.leadOf(projectId)
    if (existing) {
      ensureSession(existing)
      return existing
    }
    const now = Date.now()
    const lead: ProjectAgent = {
      id: uuid(),
      projectId,
      role: 'lead',
      name: leadNameOf(projectId),
      domain: '',
      paused: false,
      caps: {},
      created: now,
      updated: now,
    }
    tx(() => {
      records.saveAgent(lead)
      sessions.project(lead.id, projectId, cwdOf(projectId))
    })
    onAgentsChange(projectId)
    return lead
  }

  const createTeam = (input: CreateTeamInput): ProjectAgent => {
    ensureLoaded()
    const lead = ensureLead(input.projectId)
    const now = Date.now()
    const team: ProjectAgent = {
      id: uuid(),
      projectId: input.projectId,
      role: 'team',
      name: input.name.trim(),
      domain: (input.domain ?? '').trim(),
      parentId: lead.id,
      paused: input.paused ?? false,
      ...(input.budget !== undefined && { budget: input.budget }),
      caps: mergeCaps({}, input.caps),
      created: now,
      updated: now,
    }
    tx(() => {
      records.saveAgent(team)
      sessions.project(team.id, input.projectId, cwdOf(input.projectId))
    })
    onAgentsChange(input.projectId)
    return team
  }

  const update = (id: string, patch: ProjectAgentPatch): ProjectAgent => {
    ensureLoaded()
    const current = requireAgent(id)
    const nextBudget = patch.budget === null ? undefined : (patch.budget ?? current.budget)
    const next: ProjectAgent = {
      ...current,
      name: patch.name !== undefined ? patch.name.trim() : current.name,
      domain: patch.domain !== undefined ? patch.domain.trim() : current.domain,
      paused: patch.paused ?? current.paused,
      caps: mergeCaps(current.caps, patch.caps),
      updated: Date.now(),
    }
    if (nextBudget !== undefined) next.budget = nextBudget
    else delete next.budget
    records.saveAgent(next)
    onAgentsChange(next.projectId)
    schedule()
    return next
  }

  const stopSession = async (id: string) => {
    const chat = sessions.open(id)
    if (!chat) return
    const turn = turns.current(chat)
    if (turn && turns.interrupt(chat, turn.id)) await turns.wait(turn.id, 'end')
    await sessions.remove(chat.id)
  }

  const remove = async (id: string): Promise<boolean> => {
    ensureLoaded()
    const target = records.getAgent(id)
    if (!target) return false
    const children = target.role === 'lead' ? records.teamsOf(target.projectId) : []
    const doomed = [...children, target]
    for (const agent of doomed) await stopSession(agent.id)
    tx(() => {
      for (const agent of doomed) {
        records.removeAgentJobs(agent.id)
        records.removeAgent(agent.id)
      }
    })
    for (const agent of doomed) spend.forget(agent.id)
    onAgentsChange(target.projectId)
    schedule()
    return true
  }

  const held = (id: string): boolean => {
    ensureLoaded()
    const payer = spend.payerOf(id) ?? (records.getAgent(id) ? id : undefined)
    if (!payer) return false
    const agent = records.getAgent(payer)
    if (!agent) return false
    const reading = spend.of(meteredOf(agent), roster())
    return payer === id ? reading.hold !== undefined : stopsWork(reading)
  }

  const billTurn = (turn: string, payer: string, session?: string): void => {
    ensureLoaded()
    if (turns.get(turn)) {
      const affected = spend.bill(turn, payer)
      for (const id of new Set(affected)) notifyProject(id)
      schedule()
      return
    }
    if (!session) return
    bills.save({ turn, payer, session, at: Date.now() })
    notifyProject(payer)
  }

  const canMessage = (fromId: string, toId: string): string | undefined => {
    const from = records.getAgent(fromId)
    const to = records.getAgent(toId)
    if (!from || !to) return 'Both sender and recipient must be project agents.'
    return messageProblem(from, to)
  }

  const sessionOf = (id: string): Session => ensureSession(requireAgent(id))

  const createJob = (agentId: string, input: CreateJobInput): ProjectJob => {
    requireAgent(agentId)
    const now = Date.now()
    const job: ProjectJob = {
      id: uuid(),
      agentId,
      title: input.title.trim(),
      goal: (input.goal ?? '').trim(),
      done: input.done ?? false,
      paused: input.paused ?? false,
      created: now,
      updated: now,
    }
    records.saveJob(job)
    onJobsChange(agentId)
    return job
  }

  const updateJob = (id: string, patch: ProjectJobPatch): ProjectJob => {
    const current = records.getJob(id)
    if (!current) throw new Error(`No project job ${id}`)
    const next: ProjectJob = {
      ...current,
      title: patch.title !== undefined ? patch.title.trim() : current.title,
      goal: patch.goal !== undefined ? patch.goal.trim() : current.goal,
      done: patch.done ?? current.done,
      paused: patch.paused ?? current.paused,
      updated: Date.now(),
    }
    records.saveJob(next)
    onJobsChange(next.agentId)
    return next
  }

  const removeJob = (id: string): boolean => {
    const current = records.getJob(id)
    if (!current) return false
    records.removeJob(id)
    onJobsChange(current.agentId)
    return true
  }

  return {
    list: (projectId?: string) => {
      ensureLoaded()
      return records.listAgents(projectId)
    },
    get: (id: string) => {
      ensureLoaded()
      return records.getAgent(id)
    },
    leadOf: (projectId: string) => {
      ensureLoaded()
      return records.leadOf(projectId)
    },
    ensureLead,
    teamsOf: (projectId: string) => {
      ensureLoaded()
      return records.teamsOf(projectId)
    },
    createTeam,
    update,
    remove,
    summary: (id: string) => {
      ensureLoaded()
      const agent = records.getAgent(id)
      return agent ? summarize(agent, roster()) : undefined
    },
    summaries: (projectId?: string) => {
      ensureLoaded()
      const map = roster()
      return records.listAgents(projectId).map(agent => summarize(agent, map))
    },
    held,
    billTurn,
    jobs: (agentId: string) => records.listJobs(agentId),
    createJob,
    updateJob,
    removeJob,
    canMessage,
    sessionOf,
  }
}

export { createProjectAgents }
