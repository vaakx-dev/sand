import { wireHello } from '@sand/devices-contract'
import {
  projectRoutineRemove,
  projectRoutinesChange,
  projectRoutinesList,
  projectRoutineUpdate,
  type ProjectRoutine,
} from '@sand/project-routines/contract'
import {
  projectWatchRemove,
  projectWatchesChange,
  projectWatchesList,
  projectWatchUpdate,
  type ProjectWatch,
} from '@sand/project-watches/contract'
import {
  projectAgentRemove,
  projectAgentsChange,
  projectAgentsList,
  projectAgentUpdate,
  projectJobCreate,
  projectJobRemove,
  projectJobsChange,
  projectJobsList,
  projectJobUpdate,
  projectLeadOpen,
  projectTeamCreate,
  type ProjectAgentSummary,
  type ProjectJob,
} from '@sand/projects/contract'
import { joinDisposers } from '@sand/util'
import { derive, sig, untrack, type Sig } from '@vaakx-dev/vrui'
import type { ProjectsContext } from './context'

interface TeamCreateInput {
  projectId: string
  name: string
  domain?: string
  budget?: number
}

interface AgentUpdateInput {
  id: string
  name?: string
  domain?: string
  paused?: boolean
  budget?: number | null
}

interface JobCreateInput {
  agentId: string
  title: string
  goal?: string
}

interface JobUpdateInput {
  id: string
  title?: string
  goal?: string
  done?: boolean
  paused?: boolean
}

const byProject = (agents: ProjectAgentSummary[]) => {
  const grouped = new Map<string, ProjectAgentSummary[]>()
  for (const agent of agents) {
    const list = grouped.get(agent.projectId)
    if (list) list.push(agent)
    else grouped.set(agent.projectId, [agent])
  }
  return grouped
}

const projectStore = (ctx: ProjectsContext) => {
  const agents = sig<ProjectAgentSummary[] | undefined>(undefined)
  const grouped = derive(() => byProject(agents.get() ?? []))
  const indexed = derive(() => new Map((agents.get() ?? []).map(agent => [agent.id, agent])))
  const opening = new Map<string, Promise<ProjectAgentSummary | undefined>>()
  const openedProjects = new Set<string>()
  const jobBuckets = new Map<string, Sig<ProjectJob[] | undefined>>()
  const routineBuckets = new Map<string, Sig<ProjectRoutine[] | undefined>>()
  const watchBuckets = new Map<string, Sig<ProjectWatch[] | undefined>>()

  const replaceProject = (projectId: string, next: ProjectAgentSummary[]) => {
    agents.update(current => [...(current ?? []).filter(agent => agent.projectId !== projectId), ...next])
  }

  const upsertAgent = (updated: ProjectAgentSummary) => {
    agents.update(current => [...(current ?? []).filter(agent => agent.id !== updated.id), updated])
    return updated
  }

  const dropAgent = (id: string) => {
    agents.update(current => current?.filter(agent => agent.id !== id))
  }

  const refreshAll = async () => {
    const result = await ctx.wire.call(projectAgentsList, {}).catch(() => undefined)
    if (result) agents.set(result.agents)
  }

  const refreshProject = async (projectId: string) => {
    const result = await ctx.wire.call(projectAgentsList, { projectId }).catch(() => undefined)
    if (result) replaceProject(projectId, result.agents)
  }

  const openLead = (projectId: string) => {
    openedProjects.add(projectId)
    const existing = opening.get(projectId)
    if (existing) return existing
    const pending = ctx.wire
      .call(projectLeadOpen, { projectId })
      .then(({ lead, teams }) => {
        replaceProject(projectId, [lead, ...teams])
        return lead
      })
      .catch(() => undefined)
      .finally(() => opening.delete(projectId))
    opening.set(projectId, pending)
    return pending
  }

  const loadJobs = async (agentId: string, bucket: Sig<ProjectJob[] | undefined>) => {
    const result = await ctx.wire.call(projectJobsList, { agentId }).catch(() => undefined)
    bucket.set(result?.jobs ?? [])
  }

  const loadRoutines = async (agentId: string, bucket: Sig<ProjectRoutine[] | undefined>) => {
    const result = await ctx.wire.call(projectRoutinesList, { agentId }).catch(() => undefined)
    bucket.set(result?.routines ?? [])
  }

  const loadWatches = async (agentId: string, bucket: Sig<ProjectWatch[] | undefined>) => {
    const result = await ctx.wire.call(projectWatchesList, { agentId }).catch(() => undefined)
    bucket.set(result?.watches ?? [])
  }

  const bucketFor = <T>(
    map: Map<string, Sig<T[] | undefined>>,
    agentId: string,
    load: (id: string, bucket: Sig<T[] | undefined>) => Promise<void>,
  ) => {
    const found = map.get(agentId)
    if (found) return found
    const created = sig<T[] | undefined>(undefined)
    map.set(agentId, created)
    void load(agentId, created)
    return created
  }

  const greeted = () => {
    void refreshAll()
    for (const projectId of openedProjects) void openLead(projectId)
    for (const [agentId, bucket] of jobBuckets) void loadJobs(agentId, bucket)
    for (const [agentId, bucket] of routineBuckets) void loadRoutines(agentId, bucket)
    for (const [agentId, bucket] of watchBuckets) void loadWatches(agentId, bucket)
  }

  ctx.on(wireHello, greeted)
  if (ctx.wire.ready()) greeted()
  ctx.effect(() =>
    joinDisposers(
      ctx.wire.on(projectAgentsChange, ({ projectId }) => void refreshProject(projectId)),
      ctx.wire.on(projectJobsChange, ({ agentId }) => {
        const bucket = jobBuckets.get(agentId)
        if (bucket) void loadJobs(agentId, bucket)
      }),
      ctx.wire.on(projectRoutinesChange, ({ agentId }) => {
        const bucket = routineBuckets.get(agentId)
        if (bucket) void loadRoutines(agentId, bucket)
      }),
      ctx.wire.on(projectWatchesChange, ({ agentId }) => {
        const bucket = watchBuckets.get(agentId)
        if (bucket) void loadWatches(agentId, bucket)
      }),
    ),
  )

  return {
    ready: () => agents.get() !== undefined,
    agents: (projectId: string) => grouped.get().get(projectId) ?? [],
    lead: (projectId: string) => grouped.get().get(projectId)?.find(agent => agent.role === 'lead'),
    teams: (projectId: string) => (grouped.get().get(projectId) ?? []).filter(agent => agent.role === 'team'),
    find: (id: string) => indexed.get().get(id),
    openLead,
    createTeam: (input: TeamCreateInput) => ctx.wire.call(projectTeamCreate, input).then(({ agent }) => upsertAgent(agent)),
    updateAgent: (input: AgentUpdateInput) => ctx.wire.call(projectAgentUpdate, input).then(({ agent }) => upsertAgent(agent)),
    removeAgent: (id: string) => ctx.wire.call(projectAgentRemove, { id }).then(() => dropAgent(id)),
    jobs: (agentId: string) => untrack(() => bucketFor(jobBuckets, agentId, loadJobs)).get(),
    createJob: (input: JobCreateInput) =>
      ctx.wire.call(projectJobCreate, input).then(({ job }) => {
        jobBuckets.get(input.agentId)?.update(list => (list ? [...list, job] : [job]))
        return job
      }),
    updateJob: (agentId: string, input: JobUpdateInput) =>
      ctx.wire.call(projectJobUpdate, input).then(({ job }) => {
        jobBuckets.get(agentId)?.update(list => list?.map(other => (other.id === job.id ? job : other)))
        return job
      }),
    removeJob: (agentId: string, id: string) =>
      ctx.wire.call(projectJobRemove, { id }).then(() => {
        jobBuckets.get(agentId)?.update(list => list?.filter(other => other.id !== id))
      }),
    routines: (agentId: string) => untrack(() => bucketFor(routineBuckets, agentId, loadRoutines)).get(),
    toggleRoutine: (agentId: string, id: string, paused: boolean) =>
      ctx.wire.call(projectRoutineUpdate, { id, paused }).then(() => {
        const bucket = routineBuckets.get(agentId)
        if (bucket) void loadRoutines(agentId, bucket)
      }),
    removeRoutine: (agentId: string, id: string) =>
      ctx.wire.call(projectRoutineRemove, { id }).then(() => {
        routineBuckets.get(agentId)?.update(list => list?.filter(other => other.id !== id))
      }),
    watches: (agentId: string) => untrack(() => bucketFor(watchBuckets, agentId, loadWatches)).get(),
    toggleWatch: (agentId: string, id: string, paused: boolean) =>
      ctx.wire.call(projectWatchUpdate, { id, paused }).then(() => {
        const bucket = watchBuckets.get(agentId)
        if (bucket) void loadWatches(agentId, bucket)
      }),
    removeWatch: (agentId: string, id: string) =>
      ctx.wire.call(projectWatchRemove, { id }).then(() => {
        watchBuckets.get(agentId)?.update(list => list?.filter(other => other.id !== id))
      }),
  }
}

type ProjectStore = ReturnType<typeof projectStore>

export { projectStore, type AgentUpdateInput, type JobCreateInput, type JobUpdateInput, type ProjectStore, type TeamCreateInput }
