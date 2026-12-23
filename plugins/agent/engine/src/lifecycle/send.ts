import { type Prompt, promptContent, promptLabel, type Session } from '@sand/chats/contract'
import type { EngineContext } from '../context'
import type { PendingItem, Priority, SendInput, SendResult, TurnInfo } from '../contract'
import type { Owned } from '../owned'
import type { Drive } from './run'
import type { Opener, Opening, Started } from './start'

type Routed = { result: SendResult } & (
  | { kind: 'repeat' }
  | { kind: 'started'; started: Started }
  | { kind: 'pending'; running?: TurnInfo }
)

type Waiting = Required<Pick<PendingItem, 'clientRequestId' | 'prompt' | 'label' | 'origin' | 'priority' | 'fresh'>>

interface SendDeps {
  opener: Opener
  drive: Drive
  dispatch(session: Session): Promise<void>
  recover(released?: ReadonlySet<string>): void
  ready(): boolean
}

const COALESCED = new Set<Priority>(['watch'])

const LABEL_JOINER = ' · '

const merged = (first: Prompt, second: Prompt): Prompt => [...promptContent(first), ...promptContent(second)]

const waitingOf = ({ clientRequestId, prompt, label, origin = 'user', priority = 'user', fresh = false }: SendInput): Waiting => ({
  clientRequestId,
  prompt,
  label: label ?? promptLabel(prompt),
  origin,
  priority,
  fresh,
})

const steers = ({ priority, fresh }: Waiting, running: TurnInfo | undefined, held: boolean) => running !== undefined && !held && priority === 'user' && !fresh

function createSend(ctx: EngineContext, { stores, holds, announce }: Owned, { opener, drive, dispatch, recover, ready }: SendDeps) {
  const joined = (session: Session, waiting: Waiting) => {
    const alike = waiting.origin !== 'job' && COALESCED.has(waiting.priority) ? stores.pending.alike(session.id, waiting) : undefined
    if (!alike) return undefined
    stores.pending.revise(session.id, alike.id, { prompt: merged(alike.prompt, waiting.prompt), label: `${alike.label}${LABEL_JOINER}${waiting.label}` })
    return alike.id
  }

  const queued = (session: Session, waiting: Waiting, kind: PendingItem['kind']) => {
    const alike = kind === 'queue' ? joined(session, waiting) : undefined
    return alike ?? stores.pending.add(session.id, { kind, ...waiting }).id
  }

  const route = (session: Session, waiting: Waiting, opening: Opening | undefined, held: boolean): Routed => {
    const running = stores.turns.current(session.id, true)
    if (!running && opening) {
      const started = opener.open(opening)
      return { kind: 'started', started, result: { disposition: 'started', turn: started.info.id } }
    }
    const kind = steers(waiting, running, held) ? 'steer' : 'queue'
    const pending = queued(session, waiting, kind)
    const disposition = kind === 'steer' ? 'steered' : 'queued'
    return { kind: 'pending', running, result: { disposition, pending, ...(running && { turn: running.id }) } }
  }

  const store = (session: Session, waiting: Waiting, opening: Opening | undefined, held: boolean) =>
    ctx.ledger.tx((): Routed => {
      const earlier = stores.receipts.get(session.id, waiting.clientRequestId)
      if (earlier) return { kind: 'repeat', result: earlier }
      const routed = route(session, waiting, opening, held)
      stores.receipts.put(session.id, waiting.clientRequestId, routed.result)
      return routed
    })

  return async (session: Session, { settings, ...input }: SendInput): Promise<SendResult> => {
    if (settings) ctx.modelSettings.change(session, settings)
    const earlier = stores.receipts.get(session.id, input.clientRequestId)
    if (earlier) return earlier
    recover(new Set([session.id]))
    const waiting = waitingOf(input)
    const held = await holds.check(session, waiting.origin, 'send')
    const opening = held || !ready() || stores.turns.current(session.id, true) ? undefined : await opener.prepare(session, waiting)
    const routed = store(session, waiting, opening, held)
    if (routed.kind === 'started') drive.start(routed.started)
    if (routed.kind === 'pending') {
      announce.pending(session)
      if (!routed.running) dispatch(session).catch(error => ctx.report(error))
    }
    return routed.result
  }
}

export { createSend }
export type { SendDeps }
