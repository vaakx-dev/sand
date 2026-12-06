import { sessionRemove, type Session } from '@sand/chats/contract'
import { runtimeDrain } from '@sand/host-runtimes/contract'
import { errorMessage, untilAborted } from '@sand/util'
import type { JobsContext } from './context'
import { jobEnd, jobNote, jobStart, type Job, type JobSpec, type JobStatus, type JobWork } from './contract'
import type { Delivery } from './deliver'
import { notification } from './notice'

const restarted = 'Stopped before it finished. Start it again if you still need it.'
const stoppedWithChat = 'Stopped with this thread. Start it again if you still need it.'

const keptFinished = 100

export interface Entry {
  job: Job
  spec: JobSpec
  output?: string
}

export const createStore = (ctx: JobsContext, delivery: Delivery) => {
  const entries = new Map<string, Entry>()
  const silenced = new Set<string>()
  const failed = new Set<string>()

  const stop = (job: Job) => {
    if (job.status !== 'running') return
    silenced.add(job.id)
    job.cancel()
  }

  const running = () => [...entries.values()].filter(({ job }) => job.status === 'running')

  const runningFor = (parent: string) => running().filter(({ job }) => job.parent === parent)

  const stopNoted = (stopped: Entry[], reason: string) => {
    for (const { job } of stopped) stop(job)
    for (const { job, spec } of stopped) delivery.record(spec.parent, notification({ ...job, status: 'cancelled' }, reason))
    return stopped.length > 0
  }

  const stopAll = (parent: string, reason = stoppedWithChat) => stopNoted(runningFor(parent), reason)

  const failAll = (parent: string, reason: string) => {
    const stopped = runningFor(parent)
    for (const { job } of stopped) {
      failed.add(job.id)
      stop(job)
    }
    for (const { job, spec } of stopped) delivery.post(job, spec.parent, notification({ ...job, status: 'failed' }, reason))
    return stopped.length > 0
  }

  let disposing = false
  let handing = false
  ctx.on(runtimeDrain, () => {
    handing = true
  })
  ctx.effect(() => () => {
    disposing = true
    if (!handing) stopNoted(running().filter(({ spec }) => !spec.outlives()), restarted)
  })

  ctx.on(sessionRemove, id => {
    for (const { job } of entries.values()) {
      if (job.parent !== id) continue
      stop(job)
      entries.delete(job.id)
    }
  })

  const prune = () => {
    const finished = [...entries.values()].filter(({ job }) => job.status !== 'running').sort((a, b) => (a.job.ended ?? 0) - (b.job.ended ?? 0))
    for (const { job } of finished.slice(0, -keptFinished)) entries.delete(job.id)
  }

  ctx.on(jobNote, ({ id, text }) => {
    const entry = entries.get(id)
    if (entry) entry.job.note = text
  })

  const deliver = (job: Job, parent: Session, output: string) => {
    const text = notification(job, output)
    if (job.status === 'cancelled' && !ctx.turns.current(parent)) delivery.record(parent, text)
    else delivery.post(job, parent, text)
  }

  const launch = (entry: Entry, work: JobWork) => {
    const { job, spec } = entry
    const controller = new AbortController()
    job.status = 'running'
    job.cancel = () => controller.abort()
    delete job.ended
    delete entry.output
    ctx.emit(jobStart, job)
    const finish = (status: JobStatus, output: string) => {
      job.status = status
      job.ended = Date.now()
      entry.output = output
      ctx.emit(jobEnd, job, output)
      prune()
      if (!silenced.delete(job.id) && !disposing && !handing) deliver(job, spec.parent, output)
    }
    const statusFor = (fallback: JobStatus) => (failed.delete(job.id) ? 'failed' : fallback)
    untilAborted(work(controller.signal, job), controller.signal)
      .then(
        output => finish(statusFor(controller.signal.aborted ? 'cancelled' : 'done'), output),
        error => finish(statusFor(controller.signal.aborted ? 'cancelled' : 'failed'), errorMessage(error)),
      )
      .catch(error => ctx.report(error))
  }

  const start = (spec: JobSpec) => {
    const job: Job = {
      id: spec.id ?? `job_${Bun.randomUUIDv7().slice(-8)}`,
      label: spec.label,
      command: spec.command,
      cwd: spec.cwd,
      parent: spec.parent.id,
      ...(spec.origin && { origin: spec.origin }),
      status: 'running',
      started: spec.started ?? Date.now(),
      cancel: () => {},
    }
    const entry: Entry = { job, spec }
    entries.set(job.id, entry)
    launch(entry, spec.work)
    return job
  }

  const list = (parent?: string) => [...entries.values()].map(({ job }) => job).filter(job => !parent || job.parent === parent)

  const own = (parent: string, id: string) => {
    const entry = entries.get(id)
    if (!entry || entry.job.parent !== parent) throw new Error(`No job ${id} in this thread. Call jobs to list yours.`)
    return entry
  }

  return { start, list, own, stop, stopAll, failAll }
}

export type Store = ReturnType<typeof createStore>
