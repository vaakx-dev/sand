import { AccountGone, UsageLimited } from '@sand/accounts/contract'
import { type Message, type Session, sessions, textOf } from '@sand/chats/contract'
import { runtime } from '@sand/host-runtimes/contract'
import { errorMessage, isRecord, joinDisposers } from '@sand/util'
import { enrichTurnInfo } from '../agent'
import type { EngineContext } from '../context'
import { Interruption, turnEnd, type TurnEnding, type Step, type TurnInfo, turnReady, type TurnResult, turnStart, type TurnStatus } from '../contract'
import { createPartial } from '../loop/partial'
import { runReact } from '../loop/react'
import { createHooks } from '../loop/step'
import type { TurnHooks, TurnRun } from '../loop/turn'
import type { Owned } from '../owned'
import type { Holding } from '../store/pending'
import type { Begun } from './start'

const statuses: Partial<Record<TurnResult['stopReason'], TurnStatus>> = {
  interrupted: 'interrupted',
  error: 'failed',
  limited: 'failed',
  moved: 'failed',
  reloaded: 'interrupted',
  refusal: 'failed',
  max_tokens: 'failed',
}

const unfinished: Partial<Record<TurnResult['stopReason'], string>> = {
  refusal: 'The model declined to continue',
  max_tokens: 'The reply stopped at the output token limit',
}

const holdings: Partial<Record<TurnResult['stopReason'], Holding>> = { interrupted: 'user', error: 'user' }

const detailOf = (error: unknown) => (isRecord(error) && typeof error.detail === 'string' && error.detail) || undefined

interface Outcome {
  stopReason: TurnResult['stopReason']
  failure?: { error: unknown }
  cause?: string
  handed?: true
}

interface Opened {
  run: TurnRun
  hooks: TurnHooks
  release(): void
}

const resultOf = (run: TurnRun, { stopReason, failure, cause }: Outcome): TurnResult => {
  const detail = failure && detailOf(failure.error)
  const resetsAt = failure?.error instanceof UsageLimited ? failure.error.resetsAt : undefined
  const error = failure ? errorMessage(failure.error) : (cause ?? unfinished[stopReason])
  return {
    stopReason,
    usage: run.usage,
    text: run.reply,
    steps: run.steps,
    ...(error && { error }),
    ...(detail && { detail }),
    ...(resetsAt && { resetsAt }),
  }
}

const interrupted = ({ reason }: AbortSignal): Outcome => ({ stopReason: 'interrupted', ...(reason instanceof Interruption && { cause: reason.message }) })

const stopReasonOf = (error: unknown): TurnResult['stopReason'] => {
  if (error instanceof UsageLimited) return 'limited'
  if (error instanceof AccountGone) return 'moved'
  return 'error'
}

const failed = (error: unknown): Outcome => ({ stopReason: stopReasonOf(error), failure: { error } })

interface Driven {
  result: TurnResult
  failure?: { error: unknown }
}

interface DriverOptions {
  ended(session: Session): void
}

const MAX_PREPARING = 4

function recoveryKickoff() {
  const priority: Array<() => void> = []
  const background: Array<() => void> = []
  let active = 0

  return async (requested: boolean, prepare: () => Promise<Step>) => {
    if (active < MAX_PREPARING) active++
    else await new Promise<void>(resolve => (requested ? priority : background).push(resolve))
    try {
      return await prepare()
    } finally {
      const next = priority.shift() ?? background.shift()
      if (next) next()
      else active--
    }
  }
}

function createDriver(ctx: EngineContext, owned: Owned, { ended }: DriverOptions) {
  const { stores, leases, announce } = owned
  const kickoff = recoveryKickoff()

  const react = async ({ run, hooks }: Opened, begun: Begun, leaving: () => boolean): Promise<Outcome> => {
    try {
      if ('entry' in begun) await ctx.waterfall(turnReady, begun.entry, run.session, run.signal)
      run.signal.throwIfAborted()
      return await runReact({ signal: run.signal, hooks, leaving }, 'calls' in begun ? begun : undefined)
    } catch (error) {
      return run.signal.aborted ? interrupted(run.signal) : failed(error)
    }
  }

  const close = (run: TurnRun, result: TurnResult, partial: Message | undefined) => {
    const save = partial && run.session.prepareAppend('message', partial)
    return ctx.ledger.tx(() => {
      const { session, info } = run
      const ending: TurnEnding = { stopReason: result.stopReason, ...(result.error && { error: result.error }), ...(result.resetsAt && { resetsAt: result.resetsAt }) }
      const status = statuses[result.stopReason] ?? 'completed'
      if (!stores.turns.finish(info.id, leases.holder, { ...ending, status, ...(result.detail && { detail: result.detail }) })) return undefined
      const turn = { turn: info.id }
      save?.(turn)
      if (result.stopReason !== 'end_turn') session.append('turn-ending', ending, turn)
      return stores.pending.settle(session.id, holdings[result.stopReason] ?? 'none')
    })
  }

  const end = (run: TurnRun, outcome: Outcome) => {
    const partial = run.partial.message()
    if (partial) run.reply = textOf(partial.content)
    const result = resultOf(run, outcome)
    const changed = close(run, result, partial)
    if (changed === undefined) return undefined
    if (changed) announce.pending(run.session)
    return result
  }

  const open = (begun: Begun, external?: AbortSignal): Opened => {
    const { session } = begun
    const info = enrichTurnInfo(begun.info, owned.agentOf(session))
    const controller = new AbortController()
    const signal = external ? AbortSignal.any([external, controller.signal]) : controller.signal
    const partial = createPartial(message => stores.turns.partial(info.id, leases.holder, message))
    const callIds = 'callIds' in begun ? begun.callIds : new Set<string>()
    const run: TurnRun = { info, session, signal, partial, callIds, usage: info.usage, reply: '', steps: info.step }
    const hooks = createHooks(ctx, owned, run, 'priority' in begun ? prepare => kickoff(begun.priority, prepare) : undefined)
    const release = joinDisposers(leases.hold(info.id, controller), ctx.busy(), ctx.effect(() => run.partial.stop))
    if ('user' in begun) {
      if (info.origin === 'user') ctx.get(sessions)?.update(session.id, { talked: info.started })
      ctx.emit(turnStart, session, begun.user, info)
    }
    announce.turn(info.id)
    return { run, hooks, release }
  }

  const finish = ({ run, release }: Opened, outcome: Outcome): Driven => {
    const { session, info } = run
    let result: TurnResult
    try {
      const closed = end(run, outcome)
      if (!closed) return { result: resultOf(run, { stopReason: 'interrupted' }) }
      result = closed
    } finally {
      release()
    }
    const stored = stores.turns.get(info.id) ?? info
    const finished = enrichTurnInfo(stored, owned.agentOf(session))
    ctx.get(sessions)?.update(session.id, { seen: false })
    ctx.emit(turnEnd, session, result, finished)
    announce.turn(info.id)
    ended(session)
    return { result, ...(outcome.failure && { failure: outcome.failure }) }
  }

  const resumesMidTurn = ({ selection }: TurnInfo) => !ctx.llm.caps?.(selection.model).native

  const handOff = (opened: Opened) => {
    const { session, info } = opened.run
    if (!stores.turns.handOver(info.id, leases.holder)) return void finish(opened, { stopReason: 'interrupted' })
    opened.release()
    announce.turn(info.id)
    ctx.get(runtime)?.handed(session.id)
  }

  const keep = () => false

  const detached = async (begun: Begun) => {
    const opened = open(begun)
    const outcome = await react(opened, begun, resumesMidTurn(opened.run.info) ? leases.leaving : keep)
    if (outcome.handed) handOff(opened)
    else finish(opened, outcome)
  }

  return {
    async run(begun: Begun, signal?: AbortSignal) {
      const opened = open(begun, signal)
      return finish(opened, await react(opened, begun, keep))
    },
    start(begun: Begun) {
      void detached(begun).catch(error => ctx.report(error))
    },
  }
}

type Drive = ReturnType<typeof createDriver>

export { createDriver }
export type { Drive, Driven }
