import { type Peers, peers } from '@sand/devices-contract'
import { backgroundJobs, jobEnd, jobStart, type Job } from '@sand/jobs/contract'
import { server } from '@sand/server/contract'
import { turnChange } from '@sand/turns-contract/contract'
import { joinDisposers } from '@sand/util'
import type { OrchestratorContext } from './context'
import { helloWorking, type Working, workingChange, workingReport } from './contract'
import type { Starters } from './starters'

type Reports = Map<string, number[]>

export const createWorking = (ctx: OrchestratorContext, starters: Starters) => {
  const away = new Map<string, Reports>()

  const turnStart = (thread: string) => {
    const turn = ctx.turns.current(ctx.sessions.require(thread))
    return turn?.status === 'running' ? [turn.started] : []
  }

  const runningJobs = (starter: string) =>
    (ctx.get(backgroundJobs)?.list(starter) ?? []).filter(job => job.status === 'running').map(job => job.started)

  const reported = (starter: string) => [...away.values()].flatMap(reports => reports.get(starter) ?? [])

  const busySince = (thread: string) => {
    const starts = [...turnStart(thread), ...runningJobs(thread), ...subagents(thread)]
    return starts.length ? [Math.min(...starts)] : []
  }

  const hosted = (starter: string): number[] => ctx.sessions.children(starter).flatMap(child => busySince(child.id))

  const subagents = (starter: string) => [...hosted(starter), ...reported(starter)]

  const working = (starter: string): Working => ({ subagents: subagents(starter), background: runningJobs(starter) })

  const hostedForAway = () =>
    Object.fromEntries(
      starters
        .remote()
        .filter(starter => !ctx.sessions.open(starter))
        .map(starter => [starter, hosted(starter)] as const)
        .filter(([, starts]) => starts.length),
    )

  const workChanged = (starter: string) => {
    const session = ctx.sessions.open(starter)
    if (!session) return void ctx.get(server)?.broadcast(workingReport, [starter, hosted(starter)])
    ctx.emit(workingChange, starter)
    if (session.parent) workChanged(session.parent)
  }

  const busyChanged = (thread: string) => {
    const parent = ctx.sessions.open(thread)?.parent
    if (parent) workChanged(parent)
  }

  const reportsChanged = (changed: Iterable<string>) => {
    for (const starter of changed) if (ctx.sessions.open(starter)) workChanged(starter)
  }

  const heard = (pc: string, starter: string, starts: number[]) => {
    const reports = away.get(pc) ?? new Map<string, number[]>()
    if (starts.length) reports.set(starter, starts)
    else reports.delete(starter)
    away.set(pc, reports)
    reportsChanged([starter])
  }

  const dropped = (pc: string) => {
    const before = away.get(pc)
    away.delete(pc)
    return [...(before?.keys() ?? [])]
  }

  const greeted = (found: Peers, pc: string) => {
    const before = dropped(pc)
    const reports: Reports = new Map(Object.entries(found.hello(helloWorking, pc) ?? {}))
    away.set(pc, reports)
    reportsChanged(new Set([...before, ...reports.keys()]))
  }

  const unpaired = (found: Peers) => {
    const paired = new Set(found.list().map(pc => pc.id))
    const gone = [...away.keys()].filter(pc => !paired.has(pc))
    for (const pc of gone) reportsChanged(dropped(pc))
  }

  const jobChanged = (job: Job) => workChanged(job.parent)

  ctx.on(turnChange, info => busyChanged(info.session))
  ctx.on(jobStart, jobChanged)
  ctx.on(jobEnd, jobChanged)
  ctx.watch(server, found => found?.hello(helloWorking, hostedForAway, { fresh: true }))
  ctx.watch(peers, found => {
    if (!found) return
    for (const pc of found.connected()) greeted(found, pc)
    return joinDisposers(
      found.onOpen(pc => greeted(found, pc)),
      found.onChange(() => unpaired(found)),
      found.on(workingReport, ([starter, starts], pc) => heard(pc, starter, starts)),
    )
  })

  return working
}
