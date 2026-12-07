import type { Conversation } from '../contract'
import type { EngineContext } from '../context'
import type { Owned } from '../owned'
import type { Drive } from './run'
import type { Opener } from './start'

export interface DispatchDeps<C extends Conversation> {
  opener: Opener<C>
  drive: Drive<C>
  running(): boolean
}

export const createDispatch = <C extends Conversation>(ctx: EngineContext, { stores, holds, announce }: Owned<C>, { opener, drive, running }: DispatchDeps<C>) => {
  const hold = (conversation: C, item: string) => {
    stores.pending.hold(conversation.id, item, true)
    announce.pending(conversation)
  }

  return async (conversation: C) => {
    if (!running() || stores.turns.current(conversation.id)) return
    const next = stores.pending.next(conversation.id)
    if (!next || (await holds.check(conversation, next.origin, 'dispatch'))) return
    const opening = await opener.prepare(conversation, next).catch(() => undefined)
    if (!opening) return hold(conversation, next.id)
    const started = ctx.ledger.tx(() =>
      stores.turns.current(conversation.id) || !stores.pending.take(conversation.id, next) ? undefined : opener.open(opening, next),
    )
    if (!started) return
    announce.pending(conversation)
    drive.start(started)
  }
}

export type Dispatch<C extends Conversation> = ReturnType<typeof createDispatch<C>>
