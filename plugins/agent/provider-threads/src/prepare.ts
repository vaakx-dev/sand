import { statelessCaps, ThreadLost } from '@sand/accounts/contract'
import type { Message } from '@sand/chats/contract'
import { contextLimits } from '@sand/compaction/contract'
import type { Conversation, StepDone, TurnInfo } from '@sand/engine/contract'
import { afterCommit, phase } from '@sand/ledger/contract'
import type { Selection } from '@sand/model/contract'
import type { Dispose } from 'drydock'
import { adoption, contextOf } from './adopt'
import type { ThreadsContext } from './context'
import { type Brief, briefTools, type HandoffStrategy, type ProviderThreadInfo, type ProviderThreads, stepPrepare, stepSettle } from './contract'
import { budgetOf, currentOf, fits, nativeOf } from './handoff/budget'
import { prepareHandoff } from './handoff/deliver'
import { oversizedInput, reportedWindow } from './overflow'
import { decide } from './policy'
import { currentPath, madeBy } from './current'
import { type Built, buildRequest, windowOf } from './request'
import type { HandoffStore } from './store/handoffs'
import type { ThreadStore } from './store/threads'
import { compactedSince, extended, onPath } from './view/basis'
import { historyBefore, type Path } from './view/path'

export interface Stores {
  threads: ThreadStore
  handoffs: HandoffStore
}

interface Step {
  conversation: Conversation
  brief: Brief
  turn: TurnInfo
  path: Path
  open: ProviderThreadInfo[]
  current: number
}

interface Plan extends Built {
  thread: ProviderThreadInfo
  handoff?: string
}

const same = (thread: ProviderThreadInfo, { model }: Selection) => thread.model === model

const promptOf = (path: Path, id: string) => (path.entries[path.index.get(id) ?? -1]?.data as Message | undefined)?.content ?? []

export const createThreads = (ctx: ThreadsContext, stores: Stores, cap: number): ProviderThreads => {
  let currentBrief: Brief | undefined
  const briefOf = () => {
    if (!currentBrief) throw new Error('Nothing briefs the models of conversations')
    return currentBrief
  }
  const capsOf = (model: string) => ctx.llm.caps?.(model) ?? statelessCaps()

  const missing = (model: string) => (ctx.llm.find?.(model) ? undefined : (ctx.llm.missing?.(model).message ?? `${model} is not available; pick another model`))

  const retire = (thread: string) => {
    stores.threads.retire(thread)
    ctx.llm.release?.(thread)
  }

  const create = async ({ conversation, brief }: Step, selection: Selection, window?: number) =>
    stores.threads.create({ conversation: conversation.id, selection, system: await brief.system(conversation, selection.model), seen: [], used: Date.now(), ...(window && { window }) })

  const rebrief = async ({ conversation, brief }: Step, thread: ProviderThreadInfo) => {
    const system = await brief.system(conversation, thread.model)
    stores.threads.rebrief(thread.id, system)
    return { ...thread, system }
  }

  const adopt = async ({ conversation, brief, path }: Step, target: Selection) => {
    const { system, ...found } = adoption(conversation, path, target)
    return stores.threads.create({ conversation: conversation.id, ...found, system: system ?? (await brief.system(conversation, found.selection.model)) })
  }

  const usableOf = (thread: ProviderThreadInfo) => {
    const window = windowOf(ctx, thread)
    return window && (ctx.get(contextLimits)?.limit(window) ?? window)
  }

  const roomFor = (thread: ProviderThreadInfo, native: number, current: number, strategy: HandoffStrategy) => {
    const window = usableOf(thread)
    return { cap: strategy === 'transcript' ? Infinity : cap, ...(window && { window }), native, current }
  }

  const nativeFor = async ({ conversation, brief }: Step, thread: ProviderThreadInfo, strategy: HandoffStrategy) => {
    if (strategy === 'delta') return thread.context
    return nativeOf(thread.system, await brief.tools(conversation, []))
  }

  const handOver = async (step: Step, thread: ProviderThreadInfo, strategy: HandoffStrategy) => {
    const budget = budgetOf(roomFor(thread, await nativeFor(step, thread, strategy), step.current, strategy))
    const made = madeBy(ctx, step.path)
    const save = prepareHandoff(stores.handoffs, { ...step, thread, strategy, made, budget })
    if (!save) return thread
    return ctx.ledger.tx(() => {
      const seen = save()
      stores.threads.see(thread.id, seen)
      return { ...thread, seen }
    })
  }

  const choose = async (step: Step): Promise<ProviderThreadInfo> => {
    const { conversation, turn, path, open } = step
    const { selection } = turn
    const history = historyBefore(path, turn.prompt)
    const threads = open.length || !history || stores.threads.known(conversation.id) ? open : [await adopt(step, selection)]
    const target = threads.find(thread => same(thread, selection))
    const compacted = !!target && compactedSince(target.id, target.seen, path)
    const candidate = target && {
      thread: target,
      last: target === threads[0],
      onPath: onPath(target.seen, path),
      compacted,
      fits: fits(roomFor(target, target.context, step.current, 'delta')),
      now: Date.now(),
    }
    const transition = decide({ missing: missing(selection.model), caps: capsOf(selection.model), selection, cwd: conversation.cwd, history }, candidate)
    if (transition.type === 'reject') throw new Error(transition.reason)
    if (transition.type !== 'handoff') {
      if (!target) return create(step, selection)
      return compacted ? rebrief(step, target) : target
    }
    if (transition.strategy === 'delta' && target) return handOver(step, target, 'delta')
    if (target) {
      step.path = currentPath(ctx, conversation, undefined, turn.prompt)
      retire(target.id)
    }
    return handOver(step, await create(step, selection, target?.window), transition.strategy)
  }

  const stepOf = (conversation: Conversation, brief: Brief, turn: TurnInfo): Step => {
    const open = stores.threads.open(conversation.id)
    const target = open.find(thread => same(thread, turn.selection))
    const path = currentPath(ctx, conversation, target, turn.prompt)
    return { conversation, brief, turn, open, path, current: currentOf(promptOf(path, turn.prompt)) }
  }

  const rechoose = async (step: Step, before: ProviderThreadInfo) => {
    const thread = await choose(step)
    return thread.id === before.id ? rebrief(step, thread) : thread
  }

  const prepare = async (conversation: Conversation, turn: TurnInfo, signal: AbortSignal): Promise<Plan> => {
    const brief = briefOf()
    let step = stepOf(conversation, brief, turn)
    const build = (thread: ProviderThreadInfo) => buildRequest(ctx, stores.handoffs, brief, conversation, thread, turn.selection, step.path)
    let thread = await choose(step)
    let built = await build(thread)
    if (await ctx.bail(stepPrepare, built.request, conversation, turn, signal)) {
      step = stepOf(conversation, brief, turn)
      thread = await rechoose(step, thread)
      built = await build(thread)
    }
    stores.threads.activate(thread.id, turn.selection)
    return { ...built, thread, ...(built.request.handoff && { handoff: built.request.handoff.id }) }
  }

  const settle = (plan: Plan, { reply, usage, context, native, delivered }: StepDone) => {
    const window = context?.window
    stores.threads.settle(plan.thread.id, { seen: extended(plan.seen, reply), context: context?.used ?? contextOf(usage), ...(window && { window }), ...(native && { native }) })
    if (plan.handoff) stores.handoffs.deliver(plan.handoff, delivered ?? 'inline')
  }

  const settledRequest = ({ request }: Plan, { context }: StepDone) => {
    const window = context?.window
    return window && request.thread ? { ...request, thread: { ...request.thread, window } } : request
  }

  const lost = (plan: Plan, error: unknown) => {
    const window = reportedWindow(error)
    if (window) stores.threads.size(plan.thread.id, window)
    const native = capsOf(plan.thread.model).native
    if (!(error instanceof ThreadLost) && !(native && oversizedInput(error))) {
      stores.threads.doubt(plan.thread.id)
      return false
    }
    if (native) retire(plan.thread.id)
    return true
  }

  const release = (conversation: string) =>
    stores.threads.open(conversation).forEach(thread => ctx.llm.release?.(thread.id))

  return {
    brief(brief): Dispose {
      if (currentBrief) throw new Error('Conversations are already briefed')
      currentBrief = { ...brief, tools: async (conversation, messages) => ctx.waterfall(briefTools, await brief.tools(conversation, messages), conversation) }
      return () => {
        currentBrief = undefined
      }
    },
    async step(conversation, turn, signal) {
      const finish = phase('provider.prepare')
      const plan = await prepare(conversation, turn, signal)
      finish(plan.request.messages.length)
      return {
        request: plan.request,
        thread: plan.thread.id,
        settle(done) {
          settle(plan, done)
          afterCommit(ctx.ledger.db, () => ctx.emit(stepSettle, settledRequest(plan, done), conversation, turn, done))
        },
        lost: error => lost(plan, error),
      }
    },
    abandon: thread => stores.threads.doubt(thread),
    active: conversation => stores.threads.open(conversation)[0],
    async view(conversation) {
      const thread = stores.threads.open(conversation.id)[0]
      return thread && (await buildRequest(ctx, stores.handoffs, briefOf(), conversation, thread, thread)).request
    },
    release,
    forget(conversation) {
      release(conversation)
      stores.threads.remove(conversation)
      stores.handoffs.remove(conversation)
    },
  }
}
