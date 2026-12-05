import type { Actor } from '@sand/host-hub/contract'
import { failure } from '@sand/orchestrator/contract'
import type { ProjectAgents } from '@sand/projects/contract'
import type { Server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import { type Watch, watchChange, type Watches, watchRemove } from '@sand/watches/contract'
import type { Context } from 'drydock'
import { projectWatchCreate, projectWatchesChange, projectWatchesList, projectWatchRemove, projectWatchUpdate } from './contract'
import { checkLoop, paceOf } from './loop'
import type { PauseStore } from './state'
import { filterOf, OWNER, projectWatchOf } from './view'

const callerAgent = (actor: Actor | undefined) => (actor?.owner === 'project' ? actor.id : undefined)

const serveProjectWatches = (ctx: Context, server: Server, agents: ProjectAgents, watches: Watches, pauses: PauseStore) => {
  const listed = (agentId?: string) => {
    const kinds = watches.kinds()
    return watches.list(OWNER, agentId).map(watch => projectWatchOf(watch, kinds, pauses.paused(watch.id)))
  }

  const announce = (watch: Watch) => {
    if (watch.owner === OWNER) server.broadcast(projectWatchesChange, { agentId: watch.subject, watches: listed(watch.subject) })
  }

  const agentOf = (agentId: string | undefined, actor: Actor | undefined) => {
    const id = agentId ?? callerAgent(actor)
    if (!id) throw failure('invalid_request', 'Specify agentId')
    if (!agents.get(id)) throw failure('not_found', `No project agent ${id}`)
    return id
  }

  const checkJob = (agentId: string, jobId: string | undefined) => {
    if (!jobId) return
    if (!agents.jobs(agentId).some(job => job.id === jobId)) throw failure('invalid_request', `No job ${jobId} for project agent ${agentId}`)
  }

  const known = (id: string) => {
    const watch = watches.get(id)
    if (watch?.owner !== OWNER) throw failure('not_found', `No project watch ${id}`)
    return watch
  }

  const update = (id: string, paused: boolean | undefined) => {
    const watch = known(id)
    if (paused !== undefined) {
      pauses.setPaused(id, paused)
      announce(watch)
    }
    return { watch: projectWatchOf(watch, watches.kinds(), pauses.paused(id)) }
  }

  const remove = (id: string) => {
    known(id)
    pauses.forget(id)
    return { removed: watches.remove(id) }
  }

  return joinDisposers(
    server.handle(projectWatchesList, ({ agentId }, { actor }) => ({ watches: listed(agentId ?? callerAgent(actor)) })),
    server.handle(projectWatchCreate, async ({ agentId, label, instructions, job, kind, input, fresh, ...options }, { actor }) => {
      const subject = agentOf(agentId, actor)
      checkJob(subject, job)
      checkLoop(watches, { subject, kind, input })
      const data = { instructions, ...(job && { job }), ...(fresh && { fresh }) }
      const watch = await watches.create({ owner: OWNER, subject, kind, input, label, data, filter: filterOf(options), pace: paceOf(kind, options) })
      return { watch: projectWatchOf(watch, watches.kinds(), false) }
    }),
    server.handle(projectWatchUpdate, ({ id, paused }) => update(id, paused)),
    server.handle(projectWatchRemove, ({ id }) => remove(id)),
    ctx.on(watchChange, announce),
    ctx.on(watchRemove, watch => {
      if (watch.owner === OWNER) pauses.forget(watch.id)
      announce(watch)
    }),
  )
}

export { serveProjectWatches }
