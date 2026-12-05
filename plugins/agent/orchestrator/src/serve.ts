import { type ConversationRef, stopsWaits } from '@sand/engine/contract'
import type { Actor, Caller, InputOf, Request } from '@sand/host-hub/contract'
import { type Server, server } from '@sand/server/contract'
import { joinDisposers, untilAborted } from '@sand/util'
import { adoptBy, checkReach, checkWait, outgoing } from './acting'
import type { OrchestratorContext } from './context'
import {
  answerGrace,
  failure,
  historyRead,
  itemRead,
  type Orchestrator,
  originOf,
  reachRefusal,
  startRefusal,
  threadList,
  threadPending,
  threadRemove,
  threadReports,
  threadSend,
  threadStart,
  threadStop,
  threadForward,
  type ThreadRow,
  threadUpdate,
  threadWait,
  waitLimit,
} from './contract'
import { findThread } from './find'
import { heardBy } from './heard'
import { listThreads } from './list'
import type { Outbox } from './outbox'
import type { Pcs } from './pcs'
import type { Start } from './start'
import { changePending } from './pending'
import { stopTurn } from './stop'
import { updateThread } from './update'
import type { Waits } from './waits'

interface Served {
  threads: Orchestrator
  start: Start
  pcs: Pcs
  waits: Waits
  outbox: Outbox
  remove(thread: string, pc: string): Promise<boolean>
}

type WaitInput = Required<InputOf<typeof threadWait>>

const UNHEARD = new AbortController().signal

const forwarded = (caller: Caller) => caller.kind === 'pc'

export const serveThreads = (ctx: OrchestratorContext, { threads, start, pcs, waits, outbox, remove }: Served) => {
  const thread = (id: string) => findThread(ctx, id)

  const startFor = ({ from, ...input }: InputOf<typeof threadStart>, { device }: Caller) =>
    start({ ...input, ...(from && { from: { ...from, pc: device } }) })

  const refuseStart = async (actor: Actor | undefined) => {
    const refusal = actor && (await ctx.bail(startRefusal, actor))
    if (refusal) throw failure('denied', refusal)
  }

  const begin = async ({ pc, ...input }: InputOf<typeof threadStart>, caller: Caller) => {
    if (forwarded(caller)) return startFor(input, caller)
    if (input.from || input.subagent) throw failure('invalid_request', 'Only another PC starts a subagent through thread.start')
    const { actor } = caller
    await refuseStart(actor)
    if (pc) return pcs.start(pcs.find(pc), input)
    return start({ ...input, origin: originOf(actor, input.origin), ...(actor && { from: actor }) }, adoptBy(ctx, actor))
  }

  const waitOn = (pc: string | undefined, input: WaitInput, heard: AbortSignal) => {
    if (!pc) return threads.wait(input.session, input.until, AbortSignal.any([AbortSignal.timeout(input.timeoutMs), heard]))
    const away = (timeoutMs: number) => pcs.call(pc, threadWait, { ...input, timeoutMs }, timeoutMs + answerGrace)
    return untilAborted(away(input.timeoutMs), heard).catch(error => {
      if (!heard.aborted) throw error
      return away(0)
    })
  }

  const wait = async ({ session, until = 'attention', timeoutMs = waitLimit }: InputOf<typeof threadWait>, caller: Caller) => {
    const { actor } = caller
    checkWait(actor, session)
    await checkReach(ctx, actor, session)
    const pc = forwarded(caller) ? undefined : await pcs.ownerOf(session)
    const input = { session, until, timeoutMs }
    if (!actor) return waitOn(pc, input, UNHEARD)
    const heard = heardBy(ctx, actor, stopsWaits)
    try {
      return await waits.during(actor, session, () => waitOn(pc, input, heard.signal))
    } finally {
      void heard.stop()
    }
  }

  const send = async ({ session: id, prompt, ...input }: InputOf<typeof threadSend>, caller: Caller) => {
    const { actor } = caller
    const pc = forwarded(caller) ? undefined : await pcs.ownerOf(id)
    const signed = { ...input, prompt: threads.sign(prompt, actor), origin: originOf(actor, input.origin) }
    const message = { ...signed, ...(await outgoing(ctx, actor, id, signed.prompt)) }
    if (pc) return pcs.call(pc, threadForward, { session: id, ...message })
    return threads.send(id, message)
  }

  const reachable = async (rows: ThreadRow[], actor: Actor | undefined) => {
    if (!actor) return rows
    const refused = await Promise.all(rows.map(row => row.thread !== actor.id && ctx.bail(reachRefusal, actor, row.thread)))
    return rows.filter((_, index) => !refused[index])
  }

  const starterAsked = ({ mine, bot, thread, starter }: InputOf<typeof threadList>, actor: Actor | undefined): Actor | undefined => {
    if (mine && !actor) throw failure('invalid_request', "Only sand's own threads, bots and projects start subagents")
    if (mine) return actor
    if (starter) return starter
    if (bot) return { owner: 'bot', id: bot }
    if (thread) return { owner: 'thread', id: thread }
    return undefined
  }

  const startedBy = ({ owner, id }: Actor) => {
    const started = threads.started(owner)
    return new Set(Object.keys(started).filter(subagent => started[subagent] === id))
  }

  const askedOf = (starter: Actor) => (starter.owner === 'bot' ? { bot: starter.id } : starter.owner === 'thread' ? { thread: starter.id } : { starter })

  const list = async (input: InputOf<typeof threadList>, caller: Caller) => {
    const { mine, bot, thread, starter: _, ...filter } = input
    const starter = starterAsked(input, caller.actor)
    const here = listThreads(ctx, starter ? { ...filter, subagents: true, ids: startedBy(starter) } : filter)
    if (forwarded(caller)) return here
    return reachable(await pcs.besides(here, starter ? { ...filter, ...askedOf(starter) } : filter), caller.actor)
  }

  const conversationOf = (session: string | undefined, bot: string | undefined, project: string | undefined, actor: Actor | undefined): ConversationRef => {
    const given: ConversationRef[] = [
      ...(session !== undefined ? [{ owner: 'thread' as const, id: session }] : []),
      ...(bot !== undefined ? [{ owner: 'bot' as const, id: bot }] : []),
      ...(project !== undefined ? [{ owner: 'project' as const, id: project }] : []),
    ]
    if (given.length > 1) throw failure('invalid_request', 'Give only one of thread, bot or project')
    if (given[0]) return given[0]
    if (!actor) throw failure('invalid_request', 'Name the thread, bot or project')
    return { owner: actor.owner, id: actor.id }
  }

  const onOwner = <I extends { session?: string; bot?: string; project?: string }, O>(
    found: Server,
    request: Request<I, O>,
    here: (input: I, caller: Caller) => O | Promise<O>,
  ) =>
    found.handle(request, async (input, caller) => {
      if (!forwarded(caller)) await checkReach(ctx, caller.actor, input.session ?? input.bot ?? input.project)
      const pc = forwarded(caller) || !input.session ? undefined : await pcs.ownerOf(input.session)
      return pc ? pcs.call(pc, request, input) : here(input, caller)
    })

  ctx.watch(server, found => {
    if (!found) return
    return joinDisposers(
      found.handle(threadStart, begin),
      found.handle(threadList, list),
      found.handle(threadSend, send),
      found.handle(threadForward, ({ session, ...message }) => threads.send(session, message)),
      found.handle(threadWait, wait),
      found.handle(threadReports, ({ delivered }, { device }) => outbox.take(device, delivered)),
      found.handle(threadRemove, ({ session }, { device }) => remove(session, device)),
      onOwner(found, historyRead, ({ session, bot, project, ...reading }, { actor }) => threads.read(conversationOf(session, bot, project, actor), reading, actor)),
      onOwner(found, itemRead, ({ session, bot, project, item, offset }, { actor }) => threads.item(conversationOf(session, bot, project, actor), item, offset)),
      onOwner(found, threadPending, ({ session: id, pending, action }) => changePending(ctx, thread(id), pending, action)),
      onOwner(found, threadStop, ({ session: id }) => stopTurn(ctx, thread(id))),
      onOwner(found, threadUpdate, input => updateThread(ctx, input)),
    )
  })
}
