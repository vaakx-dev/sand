import { agentRemove, agents, type AgentSummary, isTopLevel } from '@sand/agents/contract'
import { sessions } from '@sand/chats/contract'
import { type Moment, notify } from '@sand/devices-notify/contract'
import type { Caller } from '@sand/host-hub/contract'
import { mcpTools } from '@sand/mcp-server/contract'
import { failure } from '@sand/orchestrator/contract'
import { permissions, vetCommand } from '@sand/permissions/contract'
import { type Schedule, scheduleChange, scheduleRemove as scheduleStoreRemove, schedules } from '@sand/schedules/contract'
import { type Server, server } from '@sand/server/contract'
import { shellRunner } from '@sand/shell/contract'
import { turns } from '@sand/engine/contract'
import { joinDisposers } from '@sand/util'
import { type Watch, watchChange, watches, watchRemove } from '@sand/watches/contract'
import { type Context, definePlugin } from 'drydock'
import { runCheck } from './check'
import {
  agentSchedules,
  scheduleAdd,
  scheduleList,
  schedulePause,
  scheduleRemove,
  scheduleRetry,
  scheduleRun,
  scheduleUpdate,
  schedulesChangeWire,
  scheduleWatchKinds,
} from './contract'
import { fireRoutine, ROUTINE_OWNER } from './routine'
import { createScheduleService, type UnifiedSchedules } from './service'
import { offerScheduleTools } from './tools'
import { wakeAgent, WATCH_OWNER } from './watch'

function resolveAgentId(ctx: Context, given: string | undefined, caller: Caller) {
  const id = given ?? caller.actor?.id
  if (!id) throw failure('invalid_request', 'Specify agentId')
  const roster = ctx.get(agents)
  if (roster && !roster.get(id)) throw failure('not_found', `No agent ${id}`)
  return id
}

function serveSchedules(ctx: Context, found: Server, service: UnifiedSchedules) {
  function announce(agentId: string) {
    found.broadcast(schedulesChangeWire, [agentId, service.list(agentId)])
  }

  function onSchedule(schedule: Schedule) {
    if (schedule.owner === ROUTINE_OWNER) announce(schedule.subject)
  }

  function onWatch(watch: Watch) {
    if (watch.owner === WATCH_OWNER) announce(watch.subject)
  }

  return joinDisposers(
    found.handle(scheduleList, ({ agentId }, caller) => service.list(agentId ?? caller.actor?.id)),
    found.handle(scheduleAdd, (input, caller) => {
      const agentId = resolveAgentId(ctx, input.agentId, caller)
      return service.add({ ...input, agentId })
    }),
    found.handle(scheduleUpdate, input => service.update(input)),
    found.handle(scheduleRun, ({ id }) => service.run(id)),
    found.handle(schedulePause, ({ id, paused }) => service.pause(id, paused)),
    found.handle(scheduleRemove, ({ id }) => service.remove(id)),
    found.handle(scheduleRetry, ({ id }) => service.retry(id)),
    found.handle(scheduleWatchKinds, () => service.watchKinds()),
    ctx.on(scheduleChange, onSchedule),
    ctx.on(scheduleStoreRemove, onSchedule),
    ctx.on(watchChange, onWatch),
    ctx.on(watchRemove, onWatch),
  )
}

export default definePlugin({
  name: 'agent-schedule',
  description: 'Unified timed routines and event watches for agents',
  inject: { schedules, turns, sessions },
  apply(ctx) {
    const agent = (agentId: string) => ctx.get(agents)?.get(agentId)

    const broadcast = (agentId: string) => {
      ctx.get(server)?.broadcast(schedulesChangeWire, [agentId, service.list(agentId)])
    }

    const service = createScheduleService({
      schedules: () => ctx.schedules,
      watches: () => ctx.get(watches),
      onWatchChange: broadcast,
      async runWatch(watch) {
        const session = ctx.sessions.open(watch.agentId)
        if (!session) throw failure('not_found', 'This watch has no chat')
        await ctx.turns.send(session, {
          prompt: `Manual run of “${watch.name}” for ${watch.target}. No change was reported.\n\n${watch.instructions}`,
          clientRequestId: Bun.randomUUIDv7(),
          origin: 'wake',
          priority: 'watch',
          label: watch.name,
          fresh: watch.fresh,
        })
      },
    })

    const tell = (owner: AgentSummary, moment: Moment) => {
      if (!isTopLevel(owner.role)) return
      void ctx
        .get(notify)
        ?.routeAttention({ agentId: owner.id, role: owner.role }, moment)
        .catch(error => ctx.report(error))
    }

    const check = (agentId: string, command: string, signal: AbortSignal) =>
      runCheck({ runner: ctx.get(shellRunner), vetted: vetCommand(ctx.get(permissions), agentId, command) }, command, signal)

    ctx.provide(agentSchedules, service)
    ctx.effect(() =>
      ctx.schedules.handle(
        ROUTINE_OWNER,
        fireRoutine({
          turns: ctx.turns,
          chat: agentId => ctx.sessions.open(agentId),
          agent,
          check,
          tell,
        }),
      ),
    )
    ctx.watch(watches, found => {
      if (!found) return
      return found.handle(
        WATCH_OWNER,
        wakeAgent({
          turns: ctx.turns,
          agent,
          chat: agentId => ctx.sessions.open(agentId),
          isPaused: watchId => service.isWatchPaused(watchId),
        }),
      )
    })
    ctx.on(agentRemove, agentId => service.forgetAgent(agentId))
    ctx.watch(mcpTools, found => found && offerScheduleTools(found))
    ctx.watch(server, found => found && serveSchedules(ctx, found, service))
  },
})
