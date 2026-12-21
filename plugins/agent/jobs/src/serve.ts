import { server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import { helloJobs, jobCancel, jobEnd, jobEndWire, jobNote, jobNoteWire, jobStart, jobStartWire, jobTail, type Job, type WireJob } from './contract'
import type { Store } from './store'

const HELLO_FINISHED_LIMIT = 10

const wireJob = ({ cancel: _, ...job }: Job): WireJob => job

const helloList = (jobs: Job[]): WireJob[] => {
  const running = jobs.filter(job => job.status === 'running')
  const finished = jobs
    .filter(job => job.status !== 'running')
    .toSorted((first, second) => (second.ended ?? 0) - (first.ended ?? 0))
    .slice(0, HELLO_FINISHED_LIMIT)
  return [...running, ...finished].map(wireJob)
}

export const serveJobs = (ctx: Context, store: Store) =>
  ctx.watch(server, found => {
    if (!found) return
    return joinDisposers(
      found.hello(helloJobs, () => helloList(store.list())),
      found.handle(jobTail, ({ job, parent }) => Bun.stripANSI(store.own(parent, job).spec.output(8192))),
      found.handle(jobCancel, ({ job }) => {
        store
          .list()
          .find(candidate => candidate.id === job)
          ?.cancel()
        return true
      }),
      ctx.on(jobStart, job => found.broadcast(jobStartWire, wireJob(job))),
      ctx.on(jobEnd, job => found.broadcast(jobEndWire, [wireJob(job), ''])),
      ctx.on(jobNote, note => found.broadcast(jobNoteWire, note)),
    )
  })
