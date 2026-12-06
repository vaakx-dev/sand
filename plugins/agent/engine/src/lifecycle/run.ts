import { AccountGone, UsageLimited } from '@sand/accounts/contract'
import { type Message, textOf } from '@sand/chats/contract'
import { runtime } from '@sand/host-runtimes/contract'
import { errorMessage, isRecord, joinDisposers } from '@sand/util'
import { enrichTurnInfo } from '../agent'
import { type Conversation, Interruption, turnClose, type TurnEnding, type TurnInfo, turnOpen, type TurnResult, type TurnStatus } from '../contract'
import type { EngineContext } from '../context'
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
  max_steps: 'failed',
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

interface Opened<C extends Conversation> {
  run: TurnRun<C>
  hooks: TurnHooks
  release(): void
}

const resultOf = <C extends Conversation>(run: TurnRun<C>, { stopReason, failure, cause }: Outcome): TurnResult => {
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

export interface Driven {
  result: TurnResult
  failure?: { error: unknown }
}

interface DriverOptions<C extends Conversation> {
  maxSteps: number
  ended(conversation: C): void
}

export const createDriver = <C extends Conversation>(ctx: EngineContext, owned: Owned<C>, { maxSteps, ended }: DriverOptions<C>) => {
  const { conversations, stores, leases, announce } = owned

  const react = async ({ run, hooks }: Opened<C>, begun: Begun<C>, leaving: () => boolean): Promise<Outcome> => {
    try {
      if ('entry' in begun) await conversations.ready?.(begun.entry, run.conversation, run.signal)
      run.signal.throwIfAborted()
      return await runReact({ signal: run.signal, hooks, maxSteps, steps: () => run.steps, leaving }, 'calls' in begun ? begun : undefined)
    } catch (error) {
      return run.signal.aborted ? interrupted(run.signal) : failed(error)
    }
  }

  const close = (run: TurnRun<C>, result: TurnResult, partial: Message | undefined) =>
    ctx.ledger.tx(() => {
      const { conversation, info } = run
      const ending: TurnEnding = { stopReason: result.stopReason, ...(result.error && { error: result.error }), ...(result.resetsAt && { resetsAt: result.resetsAt }) }
      const status = statuses[result.stopReason] ?? 'completed'
      if (!stores.turns.finish(info.id, leases.holder, { ...ending, status, ...(result.detail && { detail: result.detail }) })) return false
      const turn = { turn: info.id }
      if (partial) conversation.append('message', partial, turn)
      if (result.stopReason !== 'end_turn') conversation.append('turn-ending', ending, turn)
      return stores.pending.settle(conversation, holdings[result.stopReason] ?? 'none')
    })

  const end = (run: TurnRun<C>, outcome: Outcome) => {
    const partial = run.partial.message()
    if (partial) run.reply = textOf(partial.content)
    const result = resultOf(run, outcome)
    if (close(run, result, partial)) announce.pending(run.conversation)
    return result
  }

  const open = (begun: Begun<C>, external?: AbortSignal): Opened<C> => {
    const { conversation } = begun
    const info = enrichTurnInfo(begun.info, owned.agentOf(conversation))
    const controller = new AbortController()
    const signal = external ? AbortSignal.any([external, controller.signal]) : controller.signal
    const partial = createPartial(message => stores.turns.partial(info.id, message))
    const run: TurnRun<C> = { info, conversation, signal, partial, usage: info.usage, reply: '', steps: info.step }
    const hooks = createHooks(ctx, owned, run)
    const release = joinDisposers(leases.hold(info.id, controller), ctx.busy(), ctx.effect(() => run.partial.stop))
    if ('user' in begun) conversations.started?.(conversation, begun.user, info)
    announce.turn(info.id)
    ctx.emit(turnOpen, conversation, info)
    return { run, hooks, release }
  }

  const finish = ({ run, release }: Opened<C>, outcome: Outcome): Driven => {
    const { conversation, info } = run
    let result: TurnResult
    try {
      result = end(run, outcome)
    } finally {
      release()
    }
    const stored = stores.turns.get(conversations.owner, info.id) ?? info
    const finished = enrichTurnInfo(stored, owned.agentOf(conversation))
    conversations.ended?.(conversation, result, finished)
    announce.turn(info.id)
    ctx.emit(turnClose, conversation, result, finished)
    ended(conversation)
    return { result, ...(outcome.failure && { failure: outcome.failure }) }
  }

  const resumesMidTurn = ({ selection }: TurnInfo) => !ctx.llm.caps?.(selection.model).native

  const handOff = (opened: Opened<C>) => {
    const { conversation, info } = opened.run
    if (!resumesMidTurn(info)) return void finish(opened, { stopReason: 'reloaded' })
    if (!stores.turns.handOver(info.id, leases.holder)) return void finish(opened, { stopReason: 'interrupted' })
    opened.release()
    announce.turn(info.id)
    ctx.get(runtime)?.handed(conversation.id)
  }

  const keep = () => false

  const detached = async (begun: Begun<C>) => {
    const opened = open(begun)
    const outcome = await react(opened, begun, leases.leaving)
    if (outcome.handed) handOff(opened)
    else finish(opened, outcome)
  }

  return {
    async run(begun: Begun<C>, signal?: AbortSignal) {
      const opened = open(begun, signal)
      return finish(opened, await react(opened, begun, keep))
    },
    start(begun: Begun<C>) {
      detached(begun).catch(error => ctx.report(error))
    },
  }
}

export type Drive<C extends Conversation> = ReturnType<typeof createDriver<C>>
