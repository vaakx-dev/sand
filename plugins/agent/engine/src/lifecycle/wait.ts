import type { Conversation, SendResult, TurnInfo, WaitUntil } from '../contract'
import type { Owned } from '../owned'

const pollEvery = 1_000

const HELD = "It can't take turns now, so this was taken back from its queue"

const reached = (info: TurnInfo, until: WaitUntil) => info.ended !== undefined || (until === 'attention' && info.status === 'waiting')

const watched = <C extends Conversation>({ announce, leases }: Owned<C>, done: () => boolean, signal?: AbortSignal) =>
  new Promise<void>(resolve => {
    const release = leases.watch()
    const check = () => {
      if (!done() && !signal?.aborted) return
      stop()
      resolve()
    }
    const stopChanges = announce.watch(check)
    const timer = setInterval(check, pollEvery)
    const stop = () => {
      release()
      stopChanges()
      clearInterval(timer)
      signal?.removeEventListener('abort', check)
    }
    signal?.addEventListener('abort', check)
    check()
  })

export const createWait =
  <C extends Conversation>(owned: Owned<C>) =>
  async (turn: string, until: WaitUntil, signal?: AbortSignal) => {
    const { conversations, stores } = owned
    const latest = () => stores.turns.get(conversations.owner, turn)
    if (!latest()) throw new Error(`No turn ${turn}`)
    await watched(owned, () => reached(latest()!, until), signal)
    return latest()!
  }

export const createFollow = <C extends Conversation>(owned: Owned<C>) => {
  const wait = createWait(owned)
  const { stores, holds, announce } = owned

  const takeBack = (conversation: C, pending: string) => {
    if (stores.pending.remove(conversation, pending)) announce.pending(conversation)
    throw new Error(HELD)
  }

  const startedFrom = async (conversation: C, pending: string, signal?: AbortSignal) => {
    const turn = () => stores.turns.from(conversation, pending)
    const stuck = () => holds.on(conversation) || stores.pending.held(conversation, pending)
    await watched(owned, () => turn() !== undefined || !stores.pending.has(conversation, pending) || stuck(), signal)
    const started = turn()
    if (!started && stuck()) takeBack(conversation, pending)
    return started
  }

  return async (conversation: C, sent: SendResult, signal?: AbortSignal) => {
    const turn = sent.disposition === 'queued' ? await startedFrom(conversation, sent.pending, signal) : sent.turn
    return turn ? wait(turn, 'end', signal) : undefined
  }
}
