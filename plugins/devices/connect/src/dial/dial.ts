import type { Attempt, BlockReason, Route } from '@sand/devices-contract'
import { errorMessage, untilAborted } from '@sand/util'
import { trace } from '../diagnostics'
import { dialTimeout } from '../timing'
import { resumeOf } from '../engine/hello'
import { AccessRefused } from '../errors/access-refused'
import { attemptResultOf } from './classify'
import type { DialContext, DialRun } from './context'
import { type Opened, openRoute } from './open'
import { passedAsTheyCome } from './passed'
import { type PassedProbe, type Probe, probeRoute } from './probe'
import { type Resumable, resumable, resumeRoute } from './resume'
import { signClaim } from './socket'

export interface Blocked {
  reason: BlockReason
  at?: number
  by?: string
}

export type DialOutcome = { ok: true; opened: Opened } | { ok: false; cause: string; blocked?: Blocked }

type Recorder = (attempt: Attempt) => void

const resumeHeadStart = 1500

const stopped: DialOutcome = { ok: false, cause: 'stopped' }

const blockedBy = (error: unknown): Blocked | undefined => {
  if (!(error instanceof AccessRefused)) return undefined
  const { reason, at, by } = error.refusal
  if (reason === 'removed') return { reason: 'removed', ...(at !== undefined && { at }), ...(by !== undefined && { by }) }
  if (reason === 'unknown') return { reason: 'not-paired' }
  return undefined
}

const allWrongPc = (probes: Probe[]) => probes.length > 0 && probes.every(probe => !probe.ok && probe.result === 'wrong-pc')

const probeAndOpen = async (routes: Route[], context: DialContext, run: DialRun, record: Recorder): Promise<DialOutcome> => {
  let cause = 'no route answered'
  let winner: DialOutcome | undefined
  const openStop = new AbortController()
  const openRun: DialRun = { greeting: run.greeting, signal: AbortSignal.any([run.signal, openStop.signal]) }
  const done = Promise.withResolvers<DialOutcome>()

  const finish = (outcome: DialOutcome) => {
    if (winner) return
    winner = outcome
    openStop.abort()
    done.resolve(outcome)
  }

  const probes = routes.map(route =>
    probeRoute(route, context, openRun.signal).then(probe => {
      if (!probe.ok && !openRun.signal.aborted) {
        cause = probe.error
        record({ route, result: probe.result, at: Date.now(), ms: probe.ms, error: probe.error })
      }
      return probe
    }),
  )

  const openings: Promise<void>[] = []
  const launch = (probe: PassedProbe) => {
    context.identified(probe.identity)
    const started = Date.now()
    openings.push(
      openRoute(probe, context, openRun).then(
        opened => {
          if (winner || run.signal.aborted) return opened.link.close()
          record({ route: probe.route, result: 'ok', at: Date.now(), ms: probe.ms })
          finish({ ok: true, opened })
        },
        error => {
          if (winner || run.signal.aborted) return
          cause = errorMessage(error)
          record({ route: probe.route, result: attemptResultOf(error), at: Date.now(), ms: Date.now() - started, error: cause })
          const blocked = blockedBy(error)
          if (blocked) finish({ ok: false, cause, blocked })
        },
      ),
    )
  }

  void (async () => {
    for await (const probe of passedAsTheyCome(probes)) {
      if (winner || run.signal.aborted) break
      launch(probe)
    }
    const settled = await Promise.all(probes)
    await Promise.all(openings)
    if (winner) return
    if (run.signal.aborted) return finish(stopped)
    finish(allWrongPc(settled) ? { ok: false, cause, blocked: { reason: 'wrong-pc' } } : { ok: false, cause })
  })().catch(done.reject)

  return done.promise
}

const failedOrSlow = (opened: Promise<Opened | undefined>) =>
  new Promise<void>(resolve => {
    const head = setTimeout(resolve, resumeHeadStart)
    void opened.then(found => {
      clearTimeout(head)
      if (!found) resolve()
    }, resolve)
  })

const tagged = <K extends string, T>(kind: K, promise: Promise<T>) => promise.then(value => ({ kind, value }))

const firstOpened = async (resume: Resumable | undefined, routes: Route[], context: DialContext, run: DialRun, record: Recorder): Promise<DialOutcome> => {
  if (!resume) return probeAndOpen(routes, context, run, record)
  const resumed = new AbortController()
  const resumeStop = new AbortController()
  const resumeRun: DialRun = { greeting: run.greeting, signal: AbortSignal.any([run.signal, resumeStop.signal]) }
  const opened = resumeRoute(resume, context, resumeRun).then(found => {
    if (found) resumed.abort()
    return found
  })
  const probeRun: DialRun = { greeting: run.greeting, signal: AbortSignal.any([run.signal, resumed.signal]) }
  const probing = failedOrSlow(opened).then(() => (resumed.signal.aborted ? stopped : probeAndOpen(routes, context, probeRun, record)))
  const first = await Promise.race([tagged('resume', opened), tagged('probe', probing)])
  if (first.kind === 'resume' && first.value) {
    record({ route: resume.route, result: 'ok', at: Date.now(), ms: first.value.ms })
    return { ok: true, opened: first.value }
  }
  if (first.kind === 'resume') return probing
  resumeStop.abort()
  void opened.then(late => late?.link.close())
  return first.value
}

const remember = async (context: DialContext, { route, hello }: Opened, signal: AbortSignal) => {
  const resume = resumeOf(hello)
  if (!resume || route.via !== undefined) return
  const pc = context.expected().id
  const { signature } = await signClaim(context.signer, pc, resume.nonce)
  signal.throwIfAborted()
  context.resume.save(pc, { ...resume, route: route.key, signature })
}

export const dial = async (routes: Route[], context: DialContext, run: DialRun, record: Recorder): Promise<DialOutcome> => {
  const started = Date.now()
  const deadline = new AbortController()
  const timeout = setTimeout(() => deadline.abort(), dialTimeout)
  const signal = AbortSignal.any([run.signal, deadline.signal])
  trace({ event: 'dial', routes: routes.length })
  try {
    const resume = routes.length === 1 ? resumable(routes, context) : undefined
    const opening = firstOpened(resume, routes, context, { ...run, signal }, record).then(outcome => {
      if (outcome.ok && signal.aborted) outcome.opened.link.close()
      return outcome
    })
    const outcome = await untilAborted(opening, signal)
    if (!outcome.ok) return outcome
    const { link, route } = outcome.opened
    if (link.closed()) return { ok: false, cause: 'socket closed during authentication' }
    trace({ event: 'connected', route: route.kind, ms: Date.now() - started })
    void remember(context, outcome.opened, signal).catch(() => {})
    return outcome
  } catch {
    if (run.signal.aborted) return stopped
    const expired = deadline.signal.aborted
    deadline.abort()
    trace({ event: expired ? 'timeout' : 'dial-error', ms: Date.now() - started })
    return { ok: false, cause: expired ? 'dial timed out' : 'dial failed' }
  } finally {
    clearTimeout(timeout)
  }
}
