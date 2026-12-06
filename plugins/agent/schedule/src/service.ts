import { failure } from '@sand/orchestrator/contract'
import type { Schedules } from '@sand/schedules/contract'
import type { Watches } from '@sand/watches/contract'
import { z } from 'zod'
import type { AgentSchedules, ScheduleAddInput, ScheduleItem, ScheduleWatchKind } from './contract'
import { ROUTINE_OWNER, routineItemOf } from './routine'
import { whenOf } from './time'
import { checkWatchLoop, filterOf, paceOf, WATCH_OWNER, watchItemOf } from './watch'

interface ScheduleServiceDeps {
  schedules(): Schedules | undefined
  watches(): Watches | undefined
  onWatchChange(agentId: string): void
}

interface UnifiedSchedules extends AgentSchedules {
  isWatchPaused(watchId: string): boolean
  forgetAgent(agentId: string): void
}

function createScheduleService({ schedules, watches, onWatchChange }: ScheduleServiceDeps): UnifiedSchedules {
  const pausedWatches = new Set<string>()

  function requireSchedules() {
    const found = schedules()
    if (!found) throw failure('invalid_request', 'Schedules are not loaded')
    return found
  }

  function requireWatches() {
    const found = watches()
    if (!found) throw failure('invalid_request', 'Watches are not loaded')
    return found
  }

  function list(agentId?: string): ScheduleItem[] {
    const routineItems = schedules()?.list(ROUTINE_OWNER, agentId).map(routineItemOf) ?? []
    const watchService = watches()
    const kinds = watchService?.kinds() ?? []
    const watchItems =
      watchService?.list(WATCH_OWNER, agentId).map(watch => watchItemOf(watch, kinds, pausedWatches.has(watch.id))) ?? []
    return [...routineItems, ...watchItems].sort((first, second) => first.created - second.created)
  }

  async function add(input: ScheduleAddInput): Promise<ScheduleItem> {
    const agentId = input.agentId
    if (!agentId) throw failure('invalid_request', 'Specify agentId')
    if (input.kind === 'routine') {
      const store = requireSchedules()
      const data = {
        name: input.name,
        instructions: input.instructions,
        ...(input.check && { check: input.check }),
        ...(input.fresh && { fresh: input.fresh }),
      }
      const created = store.create({
        owner: ROUTINE_OWNER,
        subject: agentId,
        when: whenOf(input),
        missed: input.if_missed,
        data,
      })
      return routineItemOf(created)
    }
    const store = requireWatches()
    checkWatchLoop(store, { subject: agentId, watchKind: input.watchKind, input: input.input })
    const data = {
      instructions: input.instructions,
      ...(input.fresh && { fresh: input.fresh }),
    }
    const created = await store.create({
      owner: WATCH_OWNER,
      subject: agentId,
      kind: input.watchKind,
      input: input.input,
      label: input.name,
      data,
      filter: filterOf(input),
      pace: paceOf(input.watchKind, input),
    })
    return watchItemOf(created, store.kinds(), false)
  }

  async function pause(id: string, paused: boolean): Promise<ScheduleItem> {
    const routineStore = schedules()
    if (routineStore?.get(id)?.owner === ROUTINE_OWNER) {
      return routineItemOf(routineStore.pause(id, paused))
    }
    const watchStore = watches()
    const watch = watchStore?.get(id)
    if (watch?.owner === WATCH_OWNER && watchStore) {
      if (paused) pausedWatches.add(id)
      else pausedWatches.delete(id)
      onWatchChange(watch.subject)
      return watchItemOf(watch, watchStore.kinds(), paused)
    }
    throw failure('not_found', `No schedule ${id}`)
  }

  async function remove(id: string): Promise<boolean> {
    const routineStore = schedules()
    if (routineStore?.get(id)?.owner === ROUTINE_OWNER) {
      return routineStore.remove(id)
    }
    const watchStore = watches()
    if (watchStore?.get(id)?.owner === WATCH_OWNER) {
      pausedWatches.delete(id)
      return watchStore.remove(id)
    }
    throw failure('not_found', `No schedule ${id}`)
  }

  async function retry(id: string): Promise<ScheduleItem> {
    const routineStore = schedules()
    if (routineStore?.get(id)?.owner === ROUTINE_OWNER) {
      return routineItemOf(routineStore.retry(id))
    }
    if (watches()?.get(id)?.owner === WATCH_OWNER) {
      throw failure('invalid_request', 'Only routines can be retried')
    }
    throw failure('not_found', `No schedule ${id}`)
  }

  function watchKinds(): ScheduleWatchKind[] {
    const watchStore = watches()
    if (!watchStore) return []
    return watchStore.kinds().map(({ name, label, description, input }) => ({
      kind: name,
      label,
      description,
      input: z.toJSONSchema(input, { io: 'input' }),
    }))
  }

  function forgetAgent(agentId: string) {
    const routineStore = schedules()
    if (routineStore) {
      for (const item of routineStore.list(ROUTINE_OWNER, agentId)) routineStore.remove(item.id)
    }
    const watchStore = watches()
    if (watchStore) {
      for (const item of watchStore.list(WATCH_OWNER, agentId)) {
        pausedWatches.delete(item.id)
        watchStore.remove(item.id)
      }
    }
  }

  return {
    list,
    add,
    pause,
    remove,
    retry,
    watchKinds,
    isWatchPaused: watchId => pausedWatches.has(watchId),
    forgetAgent,
  }
}

export { createScheduleService, type ScheduleServiceDeps, type UnifiedSchedules }
