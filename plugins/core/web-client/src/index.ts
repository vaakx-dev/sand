import type { AgentSummary } from '@sand/agents/contract'
import { pcs, threadPcs, wire } from '@sand/devices-contract'
import { definePlugin } from 'drydock'
import { createCache } from './cache/service'
import {
  agents as agentsService,
  agentsChange,
  deviceCache,
  fileIndex,
  limits,
  models as modelsService,
  outbox,
  outboxChange,
  projects as projectsService,
  projectsChange,
  savedFolders as savedFoldersService,
  skillIndex,
  threads as threadsService,
  turns,
} from './contract'
import { createAgents } from './data/agents'
import { createFileIndex } from './data/files'
import { createSavedFolders } from './data/folders'
import { createLimits } from './data/limits'
import { createModels } from './data/models'
import { createProjects } from './data/projects'
import { createSkillIndex } from './data/skills'
import { onPcHello } from './greeted'
import { outboxDb } from './integrations/outbox-db'
import { wireLink } from './outbox/link'
import { createOutbox } from './outbox/outbox'
import { forgetRemovedPcs } from './pcs/forget'
import { threadPcsOf } from './pcs/thread-pcs'
import { listenThreads } from './threads/events'
import { createThreads } from './threads/service'
import { Store } from './threads/store'
import { createTurns, markStarted } from './threads/turns'

export default definePlugin({
  name: 'web-client',
  description:
    "Keeps the threads, turns, models, limits, files, skills and projects of your PCs on the page, cached in this browser by PC with room for other plugins' records, and holds messages for PCs that can't be reached until they're back, on top of the wire and the page's PCs",
  inject: { wire, pcs },
  apply(ctx) {
    const store = new Store(ctx, ctx.pcs.here().id)
    ctx.effect(() => () => store.dispose())
    const cache = createCache(ctx, store, ctx.wire, ctx.pcs)
    ctx.provide(threadPcs, threadPcsOf(store, cache.ready))
    ctx.provide(deviceCache, cache.device)
    const keptProjects = cache.device.records<unknown>('projects')
    const keptAgents = cache.device.records<AgentSummary[]>('agents')
    const agents = createAgents(ctx, ctx.wire)
    const savedFolders = createSavedFolders(ctx, ctx.wire, ctx.pcs)
    const projects = createProjects(ctx, ctx.wire, ctx.pcs, store)
    const threads = createThreads(ctx, ctx.wire, ctx.pcs, store, cache.hydrate)
    void Promise.all([keptProjects.read('lists'), cache.ready]).then(([kept]) => projects.restore(kept, store.devices()))
    ctx.on(projectsChange, () => keptProjects.write('lists', projects.kept()))
    void Promise.all([keptAgents.read('list'), cache.ready]).then(([kept]) => agents.restore(kept))
    ctx.on(agentsChange, () => {
      const list = agents.kept()
      if (list) keptAgents.write('list', list)
    })
    const models = createModels(ctx, ctx.wire, ctx.pcs, threads, store)
    forgetRemovedPcs(ctx, store, ctx.pcs, { projects, savedFolders, models })
    ctx.effect(() => listenThreads(ctx.wire, store, id => void threads.load(id)))
    ctx.provide(agentsService, agents.service)
    ctx.provide(savedFoldersService, savedFolders.service)
    ctx.provide(threadsService, threads)
    const outgoing = createOutbox({ link: wireLink(ctx.wire), saved: outboxDb, sent: markStarted(store), changed: () => ctx.emit(outboxChange) })
    onPcHello(ctx, ctx.wire, ctx.pcs, pc => void outgoing.greeted(pc))
    ctx.provide(outbox, outgoing.service)
    ctx.provide(turns, createTurns(ctx.wire, store, outgoing))
    ctx.provide(modelsService, models)
    ctx.provide(limits, createLimits(ctx, ctx.wire))
    ctx.provide(fileIndex, createFileIndex(ctx.wire, threads.cwd))
    ctx.provide(skillIndex, createSkillIndex(ctx, ctx.wire, threads))
    ctx.provide(projectsService, projects.projects)
  },
})
