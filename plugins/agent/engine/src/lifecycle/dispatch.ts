import { promptContent, type Session } from '@sand/chats/contract'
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
    while (running() && !stores.turns.current(session.id, true)) {
      const batch = stores.pending.next(session.id)
      const first = batch[0]
      if (!first || (await holds.check(session, first.origin, 'dispatch'))) return
      const prompt = batch.length === 1 ? first.prompt : batch.flatMap(item => promptContent(item.prompt))
      const opening = await opener.prepare(session, { ...first, prompt }).catch(() => undefined)
      if (!opening) return hold(session, first.id)
      const started = ctx.ledger.tx(() => {
        if (stores.turns.current(session.id, true) || !stores.pending.take(session.id, batch)) return
        return opener.open(opening, batch)
      })
      if (!started) continue
      announce.pending(session)
      drive.start(started)
      return
    }
  }
}

type Dispatch = ReturnType<typeof createDispatch>

export { createDispatch }
export type { Dispatch, DispatchDeps }
