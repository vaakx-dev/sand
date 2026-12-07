import type { Session } from '@sand/chats/contract'
import type { SendResult, TurnInfo, WaitUntil } from '../contract'
import type { Owned } from '../owned'

const pollEvery = 1_000

const HELD = "It can't take turns now, so this was taken back from its queue"

const reached = (info: TurnInfo, until: WaitUntil) => info.ended !== undefined || (until === 'attention' && info.status === 'waiting')

const watched = ({ announce, leases }: Owned, done: () => boolean, signal?: AbortSignal) =>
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

function createWait(owned: Owned) {
  return async (turn: string, until: WaitUntil, signal?: AbortSignal) => {
    const { stores } = owned
    const latest = () => stores.turns.get(turn)
    if (!latest()) throw new Error(`No turn ${turn}`)
    await watched(owned, () => reached(latest()!, until), signal)
    return latest()!
  }
}

function createFollow(owned: Owned) {
  const wait = createWait(owned)
  const { stores, holds, announce } = owned

  const takeBack = (session: Session, pending: string) => {
    if (stores.pending.remove(session.id, pending)) announce.pending(session)
    throw new Error(HELD)
  }

  const startedFrom = async (session: Session, pending: string, signal?: AbortSignal) => {
    const turn = () => stores.turns.from(session.id, pending)
    const stuck = () => holds.on(session) || stores.pending.held(session.id, pending)
    await watched(owned, () => turn() !== undefined || !stores.pending.has(session.id, pending) || stuck(), signal)
    const started = turn()
    if (!started && stuck()) takeBack(session, pending)
    return started
  }

  return async (session: Session, sent: SendResult, signal?: AbortSignal) => {
    const turn = sent.disposition === 'queued' ? await startedFrom(session, sent.pending, signal) : sent.turn
    return turn ? wait(turn, 'end', signal) : undefined
  }
}

export { createFollow, createWait }
