import { agentLimits } from '@sand/agents/contract'
import type { Actor } from '@sand/host-hub/contract'
import type { OrchestratorContext } from './context'
import type { Prompt } from '@sand/chats/contract'
import { failure, messageOut, reachRefusal } from './contract'
import type { Adopt } from './start'

export const adoptBy = (ctx: OrchestratorContext, actor: Actor | undefined): Adopt | undefined => {
  const limits = ctx.get(agentLimits)
  if (!actor || !limits) return undefined
  const scope = limits.child(ctx.sessions.require(actor.id), 'thread')
  return thread => limits.give(thread, scope)
}

export const outgoing = async (ctx: OrchestratorContext, actor: Actor | undefined, target: string, prompt: Prompt) => {
  if (!actor) return { prompt }
  const local = ctx.sessions.open(target)
  if (local && ctx.get(agentLimits)?.covers(ctx.sessions.require(actor.id), local) === false)
    throw failure('denied', `Thread ${target} may use tools you may not, so you can't message it`)
  const message = await ctx.waterfall(messageOut, { kind: 'send', prompt }, actor, target)
  if (message.kind === 'refused') throw failure('denied', message.reason)
  return { prompt: message.prompt, ...(message.priority && { priority: message.priority }) }
}

export const checkReach = async (ctx: OrchestratorContext, actor: Actor | undefined, target: string | undefined) => {
  const refusal = actor && target && target !== actor.id && (await ctx.bail(reachRefusal, actor, target))
  if (refusal) throw failure('denied', refusal)
}

export const checkWait = (actor: Actor | undefined, thread: string) => {
  if (actor?.id === thread) throw failure('invalid_request', "A thread can't wait for itself")
}
