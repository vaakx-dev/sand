import type { Session } from '@sand/chats/contract'
import { stopsWaits } from '../contract'
import type { Owned } from '../owned'

function watchMessages({ stores, announce }: Owned, session: Session) {
  const messaged = new AbortController()
  const check = () => void (stores.pending.steers(session.id).some(stopsWaits) && messaged.abort())
  const stop = announce.watchPending(queued => void (queued.id === session.id && check()))
  check()
  return { signal: messaged.signal, stop }
}

export { watchMessages }
