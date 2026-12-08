import { helloJobs } from '@sand/jobs/contract'
import { helloDelta, helloRemoved, helloSessions, helloSync } from '@sand/server/contract'
import { helloTurns, type TurnInfo } from '@sand/engine/contract'
import type { Thread } from '../contract'
import type { HelloRead } from '../greeted'
import { clearTurn } from './live'
import type { Store } from './store'

export const stale = (thread: Thread) => {
  if (thread.loaded && thread.info.head && thread.entries.has(thread.info.head)) thread.cursor = thread.info.head
  thread.loaded = false
}

type Running = Partial<Pick<TurnInfo, 'started' | 'waiting'>>

const runningOf = (read: HelloRead): Map<string, Running> => new Map(Object.entries(read(helloTurns) ?? {}))

const sameJobs = (current: Map<string, number>, next: Map<string, number>) => {
  if (current.size !== next.size) return false
  for (const [id, started] of current) if (next.get(id) !== started) return false
  return true
}

const sameWaiting = (current: Thread['waiting'], next: Thread['waiting']) =>
  current === next ||
  (current !== undefined && next !== undefined && current.kind === next.kind && current.call === next.call && current.title === next.title)

const hasLiveTurn = (thread: Thread) =>
  thread.turn || thread.started !== undefined || thread.waiting !== undefined || thread.live.length > 0

const syncLiveState = (thread: Thread, nextJobs: Map<string, number>, turn: Running | undefined) => {
  const jobsChanged = !sameJobs(thread.jobs, nextJobs)
  if (jobsChanged) thread.jobs = nextJobs
  if (!turn) {
    if (!hasLiveTurn(thread)) return jobsChanged
    thread.turn = false
    clearTurn(thread)
    return true
  }
  const nextStarted = thread.started ?? turn.started
  const turnChanged = !thread.turn || thread.started !== nextStarted || !sameWaiting(thread.waiting, turn.waiting)
  thread.turn = true
  thread.started = nextStarted
  thread.waiting = turn.waiting
  stale(thread)
  return jobsChanged || turnChanged
}

export const applyHello = (store: Store, read: HelloRead, device: string) => {
  const sessions = read(helloSessions) ?? []
  const delta = Boolean(read(helloDelta))
  const owned = () => [...store.threads.values()].filter(thread => thread.device === device)

  if (delta) {
    for (const id of read(helloRemoved) ?? []) store.remove(id)
  } else {
    const known = new Set(sessions.map(info => info.id))
    for (const thread of owned()) {
      if (!known.has(thread.id)) store.remove(thread.id)
      else stale(thread)
    }
  }

  for (const info of sessions) {
    const thread = store.upsert(info, device)
    if (delta) stale(thread)
  }

  const running = runningOf(read)
  const jobs = Map.groupBy((read(helloJobs) ?? []).filter(job => job.status === 'running'), job => job.parent)
  for (const thread of owned()) {
    const nextJobs = new Map(jobs.get(thread.id)?.map(job => [job.id, job.started]))
    const changed = syncLiveState(thread, nextJobs, running.get(thread.id))
    if (changed) {
      if (delta) stale(thread)
      store.changed(thread.id)
    }
  }

  const sync = read(helloSync)
  if (sync) store.synced.set(device, sync)
  else store.synced.delete(device)
  if (device === store.here()) store.know()
}
