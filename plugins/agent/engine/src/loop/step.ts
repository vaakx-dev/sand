import { type LLMEvent, ProviderTrouble, RequestRejected, StreamStalled } from '@sand/accounts/contract'
import { internalNoteBlock, type Message, promptContent, textOf, type ToolCallBlock, type ToolResultBlock } from '@sand/chats/contract'
import { media } from '@sand/media/contract'
import { contextOverflow, providerThreads } from '@sand/provider-threads/contract'
import { conceal } from '@sand/tools/contract'
import { sumUsage, tokensOf, usageRecord } from '@sand/usage/contract'
import { tail, untilAborted } from '@sand/util'
import type { EngineContext } from '../context'
import type { Step, TurnOrigin } from '../contract'
import { expand } from '../lifecycle/start'
import type { Owned } from '../owned'
import { watchMessages } from './messaged'
import { recoverRejected } from './rejected'
import { streamStep } from './stream'
import { runTools } from './tools'
import type { TurnHooks, TurnRun } from './turn'
import { createWaiting } from './waiting'

const noticeOrigins = new Set<TurnOrigin>(['job', 'wake', 'routine'])
const userOrigins = new Set<TurnOrigin>(['user', 'cli', 'print'])
const USER_EMPTY_REPLY_NUDGE = 'Your last reply was empty. Continue the task or give your answer.'
const SILENT_ALLOWED_NUDGE = `${USER_EMPTY_REPLY_NUDGE} If you meant to say nothing, end your turn again without writing anything.`
const troublePausesMs = [1_000, 2_000, 4_000, 8_000]
const OUTPUT_FLUSH_MS = 2_000
const MAX_STORED_OUTPUT_CHARS = 2_048

type Done = Extract<LLMEvent, { type: 'done' }>

interface Sent {
  step: Step
  done: Done
  sentAt: number
}

function createHooks(ctx: EngineContext, owned: Owned, run: TurnRun): TurnHooks {
  const { stores, leases, announce } = owned
  const { session, signal, info } = run
  const turn = { turn: info.id }
  const open = new Map<string, string>()
  let outputTimer: ReturnType<typeof setTimeout> | undefined
  let outputDirty = false

  const flushOutputs = () => {
    outputTimer = undefined
    if (!outputDirty) return
    outputDirty = false
    stores.turns.outputs(info.id, open)
  }

  const stopOutputs = () => {
    clearTimeout(outputTimer)
    outputTimer = undefined
    outputDirty = false
  }

  const wait = createWaiting(stores.turns, info.id, leases.holder, () => announce.turn(info.id))

  const append = (message: Message) => session.append('message', message, turn)

  const answer = (results: ToolResultBlock[]) =>
    results.forEach(result => {
      open.delete(result.callId)
      append({ role: 'user', content: [result] })
    })

  const output = (call: ToolCallBlock, text: string) => {
    if (!open.has(call.id)) return
    open.set(call.id, tail(text, MAX_STORED_OUTPUT_CHARS))
    if (!outputTimer) {
      stores.turns.outputs(info.id, open)
      outputTimer = setTimeout(flushOutputs, OUTPUT_FLUSH_MS)
      return
    }
    outputDirty = true
  }

  const retries = async (lost: boolean, error: unknown) =>
    lost || error instanceof StreamStalled || Boolean(await ctx.bail(contextOverflow, session, info, error, signal))

  const pause = async (trouble: ProviderTrouble, tries: number) => {
    const pauseMs = troublePausesMs[tries]
    if (pauseMs === undefined) throw new Error(`${trouble.message}. sand tried ${tries + 1} times and gave up.`, { cause: trouble })
    await untilAborted(Bun.sleep(trouble.waitMs ?? pauseMs), signal)
    return tries + 1
  }

  const send = async (again = true, tries = 0, recover = true): Promise<Sent> => {
    const threads = ctx.get(providerThreads)
    if (!threads) throw new Error('Provider threads service is not loaded')
    const step = await threads.step(session, info, signal)
    if (step.thread) stores.turns.thread(info.id, step.thread)
    const sentAt = Date.now()
    try {
      return { step, done: await streamStep(ctx, step.request, run), sentAt }
    } catch (error) {
      if (signal.aborted) throw error
      const lost = step.lost(error)
      if (error instanceof ProviderTrouble) return send(again, await pause(error, tries), recover)
      if (again && (await retries(lost, error))) return send(false, tries, recover)
      if (recover && error instanceof RequestRejected) return recoverRejected(ctx.get(media), step.request, error, () => send(false, tries, false))
      throw error
    }
  }

  const record = ({ step, sentAt, done: { message, usage, cacheTtlMs, context, source, native, delivered, finish } }: Sent) => {
    const { model } = step.request
    ctx.ledger.tx(() => {
      const reply = append(conceal(message, ctx.tools.secrets()))
      if (finish) session.append('finish', finish, turn)
      if (tokensOf(usage)) session.append('usage', usageRecord(ctx.llm.provider?.(model), model, usage, source), turn)
      run.usage = sumUsage(run.usage, usage)
      stores.turns.usage(info.id, run.usage)
      step.settle({
        usage,
        reply: reply.id,
        sentAt,
        ...(cacheTtlMs && { cacheTtlMs }),
        ...(context && { context }),
        ...(native && { native }),
        ...(delivered && { delivered }),
      })
    })
    announce.turn(info.id)
  }

  const steer = async () => {
    const steers = signal.aborted ? [] : stores.pending.steers(session.id)
    if (!steers.length) return false
    const expanded = await Promise.all(steers.map(item => expand(ctx, promptContent(item.prompt), session)))
    const taken = ctx.ledger.tx(() => {
      const kept = steers.flatMap((item, index) => (stores.pending.remove(session.id, item.id) ? [{ at: item.at, content: expanded[index]! }] : []))
      for (const { at, content } of kept) session.append('message', { role: 'user', content }, { ...turn, at })
      return kept.length > 0
    })
    if (taken) announce.pending(session)
    return taken
  }

  const suppressNudge = noticeOrigins.has(info.origin)
  const nudgeText = userOrigins.has(info.origin) ? USER_EMPTY_REPLY_NUDGE : SILENT_ALLOWED_NUDGE
  let nudged = suppressNudge
  const nudge = () => {
    if (suppressNudge || nudged) return false
    nudged = true
    append({ role: 'user', content: [internalNoteBlock('sand', nudgeText)] })
    return true
  }

  return {
    async step() {
      stores.turns.step(info.id)
      run.steps++
      const sent = await send()
      record(sent)
      run.partial.clear()
      const { message, stopReason } = sent.done
      run.reply = textOf(message.content)
      if (run.reply.trim()) nudged = false
      return { message, stopReason }
    },
    async tools(calls) {
      if (calls.length) nudged = false
      for (const call of calls) open.set(call.id, '')
      const messaged = watchMessages(owned, session)
      try {
        await runTools(ctx, calls, { cwd: session.cwd, signal, messaged: messaged.signal, conversation: session, turn: info.id, wait }, { answer: result => answer([result]), output })
      } finally {
        stopOutputs()
        messaged.stop()
      }
    },
    answer,
    steer,
    nudge,
  }
}

export { createHooks }
