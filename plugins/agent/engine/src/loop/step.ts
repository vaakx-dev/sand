import { type LLMEvent, ProviderTrouble, RequestRejected, StreamStalled } from '@sand/accounts/contract'
import { internalNoteBlock, jsonPreview, type Message, promptContent, textOf, type ToolCallBlock, type ToolResultBlock } from '@sand/chats/contract'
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

const MAX_RESULT_CHARS = 600_000

function quotedChars(text: string, remaining: number) {
  let chars = text.length + 2
  if (chars > remaining || !/[\u0000-\u001f"\\\ud800-\udfff]/.test(text)) return chars
  for (let i = 0; i < text.length && chars <= remaining; i++) {
    const code = text.charCodeAt(i)
    if (code === 34 || code === 92) chars++
    else if (code < 32) chars += code === 8 || code === 9 || code === 10 || code === 12 || code === 13 ? 1 : 5
    else if (code >= 0xd800 && code <= 0xdfff) {
      if (text.codePointAt(i)! > 0xffff) i++
      else chars += 5
    }
  }
  return chars
}

function jsonChars(value: unknown, remaining: number, depth = 0): number {
  if (depth > 64) return Infinity
  if (typeof value === 'string') return quotedChars(value, remaining)
  if (typeof value !== 'object' || !value) return (JSON.stringify(value) ?? 'null').length
  let chars = 2
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && chars <= remaining; i++) {
      if (i) chars++
      chars += jsonChars(value[i], remaining - chars, depth + 1)
    }
    return chars
  }
  for (const key in value) {
    if (chars > remaining) break
    if (!Object.hasOwn(value, key)) continue
    const item = (value as Record<string, unknown>)[key]
    if (item === undefined) continue
    if (chars > 2) chars++
    chars += quotedChars(key, remaining - chars) + 1
    chars += jsonChars(item, remaining - chars, depth + 1)
  }
  return chars
}

type Done = Extract<LLMEvent, { type: 'done' }>

interface Sent {
  step: Step
  done: Done
  sentAt: number
}

type Kickoff = (prepare: () => Promise<Step>) => Promise<Step>

function createHooks(ctx: EngineContext, owned: Owned, run: TurnRun, kickoff?: Kickoff): TurnHooks {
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
    stores.turns.outputs(info.id, leases.holder, open)
  }

  const stopOutputs = () => {
    clearTimeout(outputTimer)
    outputTimer = undefined
    outputDirty = false
  }

  const wait = createWaiting(stores.turns, info.id, leases.holder, () => announce.turn(info.id))

  const checkOwner = () => stores.turns.assertOwner(info.id, leases.holder)
  const append = (message: Message) => {
    const save = session.prepareAppend('message', message)
    return ctx.ledger.tx(() => {
      checkOwner()
      return save(turn)
    })
  }

  const answer = (results: ToolResultBlock[]) =>
    results.forEach(result => {
      open.delete(result.callId)
      const content = jsonChars(result.content, MAX_RESULT_CHARS) <= MAX_RESULT_CHARS
        ? result.content
        : [{ type: 'text' as const, text: jsonPreview(result.content, MAX_RESULT_CHARS).text + '\n… tool output truncated …' }]
      append({ role: 'user', content: [{ ...result, content }] })
    })

  const output = (call: ToolCallBlock, text: string) => {
    if (!open.has(call.id)) return
    open.set(call.id, tail(text, MAX_STORED_OUTPUT_CHARS))
    if (!outputTimer) {
      stores.turns.outputs(info.id, leases.holder, open)
      outputTimer = setTimeout(flushOutputs, OUTPUT_FLUSH_MS)
      return
    }
    outputDirty = true
  }

  const retries = async (error: unknown) =>
    error instanceof StreamStalled || Boolean(await ctx.bail(contextOverflow, session, info, error, signal))

  const pause = async (trouble: ProviderTrouble, tries: number) => {
    const pauseMs = troublePausesMs[tries]
    if (pauseMs === undefined) throw new Error(`${trouble.message}. sand tried ${tries + 1} times and gave up.`, { cause: trouble })
    await untilAborted(Bun.sleep(trouble.waitMs ?? pauseMs), signal)
    return tries + 1
  }

  const send = async (again = true, tries = 0, recover = true): Promise<Sent> => {
    const threads = ctx.get(providerThreads)
    if (!threads) throw new Error('Provider threads service is not loaded')
    const prepare = () => {
      signal.throwIfAborted()
      return threads.step(session, info, signal)
    }
    const first = kickoff
    kickoff = undefined
    const step = await (first ? first(prepare) : prepare())
    if (step.thread) stores.turns.thread(info.id, leases.holder, step.thread)
    const sentAt = Date.now()
    try {
      return { step, done: await streamStep(ctx, step.request, run), sentAt }
    } catch (error) {
      if (signal.aborted) throw error
      if (step.lost(error)) {
        if (again) return send(false, tries, recover)
        throw error
      }
      if (error instanceof ProviderTrouble) return send(again, await pause(error, tries), recover)
      if (again && (await retries(error))) return send(false, tries, recover)
      if (recover && error instanceof RequestRejected) return recoverRejected(ctx.get(media), step.request, error, () => send(false, tries, false))
      throw error
    }
  }

  const record = ({ step, sentAt, done: { message, usage, cacheTtlMs, context, source, native, delivered, finish } }: Sent) => {
    const { model } = step.request
    const save = session.prepareAppend('message', conceal(message, ctx.tools.secrets()))
    ctx.ledger.tx(() => {
      checkOwner()
      const reply = save(turn)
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
    const prepared = expanded.map(content => session.prepareAppend('message', { role: 'user', content }))
    const taken = ctx.ledger.tx(() => {
      checkOwner()
      const kept = steers.flatMap((item, index) => (stores.pending.remove(session.id, item.id) ? [{ item, save: prepared[index]! }] : []))
      for (const { item, save } of kept) save({ ...turn, at: item.at, clientRequestId: item.clientRequestId })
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
      stores.turns.step(info.id, leases.holder)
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
      checkOwner()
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
