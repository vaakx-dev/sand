import type { Session } from '@sand/chats/contract'
import type { EngineContext } from '../context'
import type { Owned } from '../owned'
import type { Drive } from './run'
import type { Opener } from './start'

interface DispatchDeps {
  opener: Opener
  drive: Drive
  running(): boolean
}

function createDispatch(ctx: EngineContext, { stores, holds, announce }: Owned, { opener, drive, running }: DispatchDeps) {
  const hold = (session: Session, item: string) => {
    stores.pending.hold(session.id, item, true)
    announce.pending(session)
  }

  return async (session: Session) => {
    if (!running() || stores.turns.current(session.id, true)) return
    const next = stores.pending.next(session.id)
    if (!next || (await holds.check(session, next.origin, 'dispatch'))) return
    const opening = await opener.prepare(session, next).catch(() => undefined)
    if (!opening) return hold(session, next.id)
    const started = ctx.ledger.tx(() =>
      stores.turns.current(session.id, true) || !stores.pending.take(session.id, next) ? undefined : opener.open(opening, next),
    )
    if (!started) return
    announce.pending(session)
    drive.start(started)
  }
}

type Dispatch = ReturnType<typeof createDispatch>

export { createDispatch }
export type { Dispatch, DispatchDeps }
