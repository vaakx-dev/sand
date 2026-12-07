import { type Prompt, promptContent, promptLabel } from '@sand/chats/contract'
import type { Conversation, PendingItem, Priority, SendInput, SendResult, TurnInfo } from '../contract'
import type { EngineContext } from '../context'
import type { Owned } from '../owned'
import type { Drive } from './run'
import type { Opener, Opening, Started } from './start'

type Routed<C extends Conversation> = { result: SendResult } & (
  | { kind: 'repeat' }
  | { kind: 'started'; started: Started<C> }
  | { kind: 'pending'; running?: TurnInfo }
)

type Waiting = Pick<PendingItem, 'prompt' | 'label' | 'origin' | 'priority' | 'fresh'>

export interface SendDeps<C extends Conversation> {
  opener: Opener<C>
  drive: Drive<C>
  dispatch(conversation: C): Promise<void>
  recover(released?: ReadonlySet<string>): void
  ready(): boolean
}

const COALESCED = new Set<Priority>(['watch'])

const LABEL_JOINER = ' · '

const merged = (first: Prompt, second: Prompt): Prompt => [...promptContent(first), ...promptContent(second)]

const waitingOf = ({ prompt, label, origin = 'user', priority = 'user', fresh = false }: SendInput): Waiting => ({
  prompt,
  label: label ?? promptLabel(prompt),
  origin,
  priority,
  fresh,
})

const steers = ({ priority, fresh }: Waiting, running: TurnInfo | undefined, held: boolean) => running !== undefined && !held && priority === 'user' && !fresh

export const createSend = <C extends Conversation>(ctx: EngineContext, { stores, holds, announce }: Owned<C>, { opener, drive, dispatch, recover, ready }: SendDeps<C>) => {
  const joined = (conversation: C, waiting: Waiting) => {
    const alike = COALESCED.has(waiting.priority) ? stores.pending.alike(conversation.id, waiting) : undefined
    if (!alike) return undefined
    stores.pending.revise(conversation.id, alike.id, { prompt: merged(alike.prompt, waiting.prompt), label: `${alike.label}${LABEL_JOINER}${waiting.label}` })
    return alike.id
  }

  const queued = (conversation: C, waiting: Waiting, kind: PendingItem['kind']) => {
    const alike = kind === 'queue' ? joined(conversation, waiting) : undefined
    return alike ?? stores.pending.add(conversation.id, { kind, ...waiting }).id
  }

  const route = (conversation: C, waiting: Waiting, opening: Opening<C> | undefined, held: boolean): Routed<C> => {
    const running = stores.turns.current(conversation.id)
    if (!running && opening) {
      const started = opener.open(opening)
      return { kind: 'started', started, result: { disposition: 'started', turn: started.info.id } }
    }
    const kind = steers(waiting, running, held) ? 'steer' : 'queue'
    const pending = queued(conversation, waiting, kind)
    const disposition = kind === 'steer' ? 'steered' : 'queued'
    return { kind: 'pending', running, result: { disposition, pending, ...(running && { turn: running.id }) } }
  }

  const store = (conversation: C, request: string, waiting: Waiting, opening: Opening<C> | undefined, held: boolean) =>
    ctx.ledger.tx((): Routed<C> => {
      const earlier = stores.receipts.get(conversation.id, request)
      if (earlier) return { kind: 'repeat', result: earlier }
      const routed = route(conversation, waiting, opening, held)
      stores.receipts.put(conversation.id, request, routed.result)
      return routed
    })

  return async (conversation: C, input: SendInput): Promise<SendResult> => {
    const earlier = stores.receipts.get(conversation.id, input.clientRequestId)
    if (earlier) return earlier
    recover(new Set([conversation.id]))
    const waiting = waitingOf(input)
    const held = await holds.check(conversation, waiting.origin, 'send')
    const opening = held || !ready() || stores.turns.current(conversation.id) ? undefined : await opener.prepare(conversation, waiting)
    const routed = store(conversation, input.clientRequestId, waiting, opening, held)
    if (routed.kind === 'started') drive.start(routed.started)
    if (routed.kind === 'pending') {
      announce.pending(conversation)
      if (!routed.running) dispatch(conversation).catch(error => ctx.report(error))
    }
    return routed.result
  }
}
