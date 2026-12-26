import { wireHello } from '@sand/devices-contract'
import type { FolderAddInput } from '@sand/folders/contract'
import { toastsOf } from '@sand/toasts/contract'
import { savedFoldersChange, threadRouteKind } from '@sand/web-client/contract'
import { derive, sig, untrack } from '@sand/reactive'
import type { BotsContext } from './context'
import { pendingCreates } from './pending'
import { agentRoute } from './work'
import { shellChange } from '@sand/ui-shell/contract'

import {
  scheduleAdd,
  scheduleList,
  schedulePause,
  scheduleRemove,
  scheduleRetry,
  scheduleRun,
  scheduleUpdate,
  type ScheduleUpdateInput,
  schedulesChangeWire,
  type ScheduleAddInput,
  type ScheduleItem,
} from '@sand/agent-schedule/contract'
import {
  agentCreate,
  agentDelete,
  agentGet,
  agentRemoveWire,
  agentSend,
  agentStop,
  agentUpdate,
  type AgentCreateInput,
  type AgentSendInput,
  type AgentSummary,
  type AgentUpdatePatch,
} from '@sand/agents/contract'

function distinctGroups(list: AgentSummary[]) {
  const seen = new Set<string>()
  for (const agent of list) {
    const label = agent.group?.trim()
    if (label) seen.add(label)
  }
  return [...seen].sort((first, second) => first.localeCompare(second))
}

function foldersView(ctx: BotsContext) {
  const version = sig(0)
  ctx.on(savedFoldersChange, () => version.update(count => count + 1))

  const list = derive(() => {
    version.get()
    return ctx.savedFolders.device()
  })

  return {
    list,
    add: (input: FolderAddInput) => ctx.savedFolders.add(input),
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
      const index = list.findIndex(other => other.id === item.id)
      next.set(item.agentId, index < 0 ? [...list, item] : list.with(index, item))
      return next
    })
    return item
  }

  const drop = (id: string) =>
    byAgent.update(current => {
      const next = new Map(current)
      for (const [agentId, items] of next) {
        if (items.some(item => item.id === id))
          next.set(
            agentId,
            items.filter(item => item.id !== id),
          )
      }
      return next
    })

  return {
    list(agentId: string) {
      if (!asked.has(agentId)) untrack(() => refresh(agentId))
      return byAgent.get().get(agentId)
    },
    add: (input: ScheduleAddInput) => ctx.wire.call(scheduleAdd, input).then(upsert),
    update: (input: ScheduleUpdateInput) => ctx.wire.call(scheduleUpdate, input).then(upsert),
    run: (id: string) => ctx.wire.call(scheduleRun, { id }),
    pause: (id: string, paused: boolean) => ctx.wire.call(schedulePause, { id, paused }).then(upsert),
    remove: (id: string) =>
      ctx.wire.call(scheduleRemove, { id }).then(removed => {
        if (removed) drop(id)
        return removed
      }),
    retry: (id: string) => ctx.wire.call(scheduleRetry, { id }).then(upsert),
  }
}

function agentLookup(ctx: BotsContext, find: (id: string) => AgentSummary | undefined) {
  const missing = sig<string | undefined>(undefined)
  const loading = new Map<string, Promise<AgentSummary | undefined>>()

  function load(id: string) {
    const known = find(id)
    if (known || !ctx.wire.ready()) return Promise.resolve(known)
    const existing = loading.get(id)
    if (existing) return existing
    const request = ctx.wire.call(agentGet, { agentId: id }).then(agent => {
      if (loading.get(id) !== request) return
      return find(id) ?? (agent && ctx.agents.keep(agent))
    }).finally(() => {
      if (loading.get(id) === request) loading.delete(id)
    })
    loading.set(id, request)
    return request
  }

  async function resolve() {
    const { kind, id } = ctx.shell.current()
    if (!id || (kind !== agentRoute && kind !== threadRouteKind) || find(id) || !ctx.wire.ready()) return
    missing.set(undefined)
    try {
      const agent = await load(id)
      const current = ctx.shell.current()
      if (current.id !== id || loading.has(id)) return
      if (!agent) return missing.set(id)
      if (agent.role !== 'thread' && current.kind === threadRouteKind) ctx.shell.open({ kind: agentRoute, id }, { replace: true })
    } catch (error) {
      ctx.report(error)
    }
  }

  ctx.on(shellChange, () => void resolve())
  ctx.on(wireHello, () => {
    loading.clear()
    void resolve()
  })
  ctx.effect(() => ctx.wire.on(agentRemoveWire, id => {
    loading.delete(id)
    if (ctx.shell.current().id === id) missing.set(id)
  }))
  return { resolve, load, missing: (id: string) => missing.get() === id }
}

function botStore(ctx: BotsContext) {
  const agents = ctx.agents
  const savedFolders = foldersView(ctx)
  const schedules = schedulesSync(ctx)
  const pending = pendingCreates(ctx, {
    create: input => ctx.wire.call(agentCreate, input).then(agents.keep),
    send: (agentId, prompt) =>
      toastsOf(ctx).attempt('Couldn’t send the first message', () => ctx.wire.call(agentSend, { agentId, prompt, clientRequestId: crypto.randomUUID() })),
  })

  const withPending = (base: AgentSummary[] | undefined, extra: AgentSummary[]) => {
    if (!extra.length) return base
    return base ? [...base, ...extra] : extra
  }
  const all = () => withPending(agents.loaded() ? agents.list() : undefined, pending.list())
  const bots = () => withPending(agents.loaded() ? agents.byRole('bot') : undefined, pending.list().filter(agent => agent.role === 'bot'))
  const find = (id: string) => agents.get(id) ?? pending.get(id)?.summary
  const selected = agentLookup(ctx, find)

  return {
    agents: all,
    bots,
    find,
    selected,
    children: (parentId: string) => (all() ?? []).filter(agent => agent.parent === parentId && agent.role === 'sub'),
    groups: () => distinctGroups(bots() ?? []),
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
