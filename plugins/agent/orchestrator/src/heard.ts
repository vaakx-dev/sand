import type { ConversationRef, PendingItem } from '@sand/engine/contract'
import { turnPending } from '@sand/turns-contract/contract'
import type { OrchestratorContext } from './context'

const pendingFor = (ctx: OrchestratorContext, by: ConversationRef) => {
  const session = ctx.sessions.open(by.id)
  return session ? ctx.turns.pending(session) : []
}

export const heardBy = (ctx: OrchestratorContext, by: ConversationRef, heard: (item: PendingItem) => boolean) => {
  const controller = new AbortController()
  const check = () => void (pendingFor(ctx, by).some(heard) && controller.abort())
  const stop = ctx.on(turnPending, changed => void (changed.id === by.id && check()))
  check()
  return { signal: controller.signal, stop }
}
