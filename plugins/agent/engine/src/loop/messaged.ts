import { type Conversation, stopsWaits } from '../contract'
import type { Owned } from '../owned'

export const watchMessages = <C extends Conversation>({ stores, announce }: Owned<C>, conversation: C) => {
  const messaged = new AbortController()
  const check = () => void (stores.pending.steers(conversation.id).some(stopsWaits) && messaged.abort())
  const stop = announce.watchPending(queued => void (queued.id === conversation.id && check()))
  check()
  return { signal: messaged.signal, stop }
}
