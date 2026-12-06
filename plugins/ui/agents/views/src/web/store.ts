import {
  scheduleAdd,
  scheduleList,
  schedulePause,
  scheduleRemove,
  scheduleRetry,
  schedulesChangeWire,
  type ScheduleAddInput,
  type ScheduleItem,
} from '@sand/agent-schedule/contract'
import {
  agentChangeWire,
  agentCreate,
  agentDelete,
  agentRemoveWire,
  agentSend,
  agentStop,
  agentUpdate,
  agentsChangeWire,
  helloAgents,
  type AgentCreateInput,
  type AgentRole,
  type AgentSendInput,
  type AgentSummary,
  type AgentUpdatePatch,
  type ChildAgentRole,
} from '@sand/agents/contract'
import { wireHello } from '@sand/devices-contract'
import { folderAdd, foldersChangeWire, helloFolders, type FolderAddInput, type SavedFolderList } from '@sand/folders/contract'
import { owned } from '@sand/reactive'
import { toastsOf } from '@sand/toasts/contract'
import { joinDisposers } from '@sand/util'
import { deviceCache, type DeviceRecords } from '@sand/web-client/contract'
import { derive, effect, sig, untrack } from '@vaakx-dev/vrui'
import type { BotsContext } from './context'
import { pendingCreates } from './pending'

function byCreated(list: AgentSummary[]) {
  return [...list].sort((first, second) => first.created - second.created)
}

function distinctGroups(list: AgentSummary[]) {
  const seen = new Set<string>()
  for (const agent of list) {
    const label = agent.group?.trim()
    if (label) seen.add(label)
  }
  return [...seen].sort((first, second) => first.localeCompare(second))
}

function agentsSync(ctx: BotsContext) {
  const loaded = sig<AgentSummary[] | undefined>(undefined)
  const sorted = derive(() => {
    const list = loaded.get()
    return list && byCreated(list)
  })

  const keep = (item: AgentSummary) => {
    loaded.update(list => (list ? [...list.filter(other => other.id !== item.id), item] : [item]))
    return item
  }
  const replace = (list: AgentSummary[]) => loaded.set(list)
  const drop = (id: string) => loaded.update(list => list?.filter(other => other.id !== id))

  const kept = sig<DeviceRecords<AgentSummary[]> | undefined>(undefined)

  const restore = async (records: DeviceRecords<AgentSummary[]>) => {
    const list = await records.read('list')
    if (list && loaded.get() === undefined) loaded.set(list)
  }

  ctx.watch(deviceCache, found => {
    const records = found?.records<AgentSummary[]>('agents')
    kept.set(records)
    if (records) void restore(records)
  })
  owned(ctx, () =>
    effect(() => {
      const list = loaded.get()
      if (list) kept.get()?.write('list', list)
    }),
  )

  const greeted = () => loaded.set(ctx.wire.hello(helloAgents) ?? [])
  ctx.on(wireHello, greeted)
  if (ctx.wire.ready()) greeted()
  ctx.effect(() => joinDisposers(ctx.wire.on(agentsChangeWire, replace), ctx.wire.on(agentChangeWire, keep), ctx.wire.on(agentRemoveWire, drop)))

  return {
    list: sorted,
    find: (id: string) => loaded.get()?.find(item => item.id === id),
    keep,
    drop,
  }
}

function foldersSync(ctx: BotsContext) {
  const loaded = sig<SavedFolderList | undefined>(undefined)
  const greeted = () => {
    const found = ctx.wire.hello(helloFolders)
    if (found) loaded.set(found)
  }
  ctx.on(wireHello, greeted)
  if (ctx.wire.ready()) greeted()
  ctx.effect(() => ctx.wire.on(foldersChangeWire, next => loaded.set(next)))
  return {
    list: loaded,
    add: (input: FolderAddInput) => ctx.wire.call(folderAdd, input),
  }
}

function schedulesSync(ctx: BotsContext) {
  const byAgent = sig<ReadonlyMap<string, ScheduleItem[]>>(new Map())
  const asked = new Set<string>()

  const store = (agentId: string, items: ScheduleItem[]) =>
    byAgent.update(current => {
      const next = new Map(current)
      next.set(agentId, items)
      return next
    })

  const refresh = (agentId: string) => {
    if (!ctx.wire.ready()) return
    asked.add(agentId)
    void ctx.wire.call(scheduleList, { agentId }).then(
      items => store(agentId, items),
      error => ctx.report(error),
    )
  }

  ctx.on(wireHello, () => {
    for (const agentId of asked) refresh(agentId)
  })
  ctx.effect(() => ctx.wire.on(schedulesChangeWire, ([agentId, items]) => store(agentId, items)))

  const upsert = (item: ScheduleItem) => {
    byAgent.update(current => {
      const next = new Map(current)
      const list = next.get(item.agentId) ?? []
      next.set(item.agentId, [...list.filter(other => other.id !== item.id), item])
      return next
    })
    return item
  }

  const drop = (id: string) =>
    byAgent.update(current => {
      const next = new Map(current)
      for (const [agentId, items] of next) {
        if (items.some(item => item.id === id)) next.set(agentId, items.filter(item => item.id !== id))
      }
      return next
    })

  return {
    list(agentId: string) {
      if (!asked.has(agentId)) untrack(() => refresh(agentId))
      return byAgent.get().get(agentId)
    },
    add: (input: ScheduleAddInput) => ctx.wire.call(scheduleAdd, input).then(upsert),
    pause: (id: string, paused: boolean) => ctx.wire.call(schedulePause, { id, paused }).then(upsert),
    remove: (id: string) =>
      ctx.wire.call(scheduleRemove, { id }).then(removed => {
        if (removed) drop(id)
        return removed
      }),
    retry: (id: string) => ctx.wire.call(scheduleRetry, { id }).then(upsert),
  }
}

function botStore(ctx: BotsContext) {
  const agents = agentsSync(ctx)
  const savedFolders = foldersSync(ctx)
  const schedules = schedulesSync(ctx)
  const pending = pendingCreates(ctx, {
    create: input => ctx.wire.call(agentCreate, input).then(agents.keep),
    send: (agentId, prompt) =>
      toastsOf(ctx).attempt('Couldn’t send the first message', () =>
        ctx.wire.call(agentSend, { agentId, prompt, clientRequestId: crypto.randomUUID() }),
      ),
  })

  const all = derive(() => {
    const base = agents.list.get()
    const extra = pending.list()
    if (!extra.length) return base
    return base ? [...base, ...extra] : extra
  })
  const bots = derive(() => all.get()?.filter(agent => agent.role === 'bot'))
  const projects = derive(() => all.get()?.filter(agent => agent.role === 'project'))
  const roster = derive(() => all.get()?.filter(agent => agent.role === 'bot' || agent.role === 'project'))

  const byRole = (role: Extract<AgentRole, 'bot' | 'project'>) => (role === 'project' ? projects.get() : bots.get()) ?? []

  return {
    agents: all,
    bots,
    projects,
    roster,
    find: (id: string) => agents.find(id) ?? pending.get(id)?.summary,
    children: (parentId: string, role?: ChildAgentRole) =>
      (all.get() ?? []).filter(agent => agent.parent === parentId && (!role || agent.role === role)),
    groups: (role: Extract<AgentRole, 'bot' | 'project'>) => distinctGroups(byRole(role)),
    create: (input: AgentCreateInput) => ctx.wire.call(agentCreate, input).then(agents.keep),
    startCreate: pending.start,
    pendingCreate: pending.get,
    retryCreate: pending.retry,
    dismissCreate: pending.dismiss,
    update: (agentId: string, patch: AgentUpdatePatch) => ctx.wire.call(agentUpdate, { agentId, patch }).then(agents.keep),
    remove: (agentId: string) => ctx.wire.call(agentDelete, { agentId }).then(() => agents.drop(agentId)),
    send: (input: AgentSendInput) => ctx.wire.call(agentSend, input),
    stop: (agentId: string, turn?: string) => ctx.wire.call(agentStop, { agentId, ...(turn && { turn }) }),
    savedFolders,
    schedules,
  }
}

type BotStore = ReturnType<typeof botStore>

export { botStore, type BotStore }
