import type { Selection } from '@sand/accounts/contract'
import { type Entry, type Message, promptContent, type Session, sessions, type UserContent } from '@sand/chats/contract'
import type { EngineContext } from '../context'
import { freshEntry, type PendingItem, type TurnInfo, type TurnOrigin, turnPrompt } from '../contract'
import type { Resumption } from '../loop/turn'
import type { Owned } from '../owned'

interface Opening {
  clientRequestId?: string
  session: Session
  user: Message
  append: ReturnType<Session['prepareAppend']>
  selection: Selection
  origin: TurnOrigin
  fresh: boolean
}

type Asked = Pick<PendingItem, 'clientRequestId' | 'prompt' | 'origin' | 'fresh'>

interface Started {
  session: Session
  info: TurnInfo
  entry: Entry
  user: Message
}

interface Resumed extends Resumption {
  callIds: Set<string>
  priority: boolean
  session: Session
  info: TurnInfo
}

type Begun = Started | Resumed

async function expand(ctx: EngineContext, content: UserContent[], session: Session): Promise<UserContent[]> {
  if (session.archived !== null) ctx.get(sessions)?.update(session.id, { archived: null })
  return ctx.waterfall(turnPrompt, content, session)
}

function createOpener(ctx: EngineContext, { stores, leases }: Owned) {
  return {
    async prepare(session: Session, { clientRequestId, prompt, origin, fresh }: Asked): Promise<Opening> {
      const selection = ctx.modelSettings.select(session)
      if (!selection) throw new Error('Pick a model')
      const user: Message = { role: 'user', content: await expand(ctx, promptContent(prompt), session) }
      return { session, user, selection, origin, fresh, clientRequestId, append: session.prepareAppend('message', user) }
    },
    open({ session, user, selection, origin, fresh, clientRequestId, append }: Opening, queued: PendingItem[] = []): Started {
      const id = Bun.randomUUIDv7()
      const started = Date.now()
      const at = queued[0]?.at ?? started
      if (fresh) session.append(freshEntry, null, { at })
      const entry = append({ turn: id, at, clientRequestId, promptOrigin: origin })
      const info = stores.turns.open({
        id,
        session: session.id,
        origin,
        selection,
        prompt: entry.id,
        holder: leases.holder,
        lease: leases.until(),
        started,
        pending: queued.map(item => item.id),
      })
      return { session, info, entry, user }
    },
  }
}

type Opener = ReturnType<typeof createOpener>

export { createOpener, expand }
export type { Asked, Begun, Opener, Opening, Resumed, Started }
