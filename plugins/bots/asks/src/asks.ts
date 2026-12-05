import { botName, type Bots, messagePriority, messageProblem } from '@sand/bots/contract'
import { type Entry, type Message, promptContent, promptLabel, promptText, type Session, type Sessions } from '@sand/chats/contract'
import type { Notify } from '@sand/devices-notify/contract'
import type { Actor, InputOf } from '@sand/host-hub/contract'
import type { Outgoing } from '@sand/orchestrator/contract'
import { type Priority, type SendResult, turnStart, type Turns } from '@sand/turns-contract/contract'
import { uuid } from '@sand/util'
import type { Context } from 'drydock'
import type { Ask, botAsk, botReply, Link } from './contract'
import { type Envelope, envelopeTag, type Held, type Seal, withoutEnvelopes } from './envelope'
import { breach, type Stop } from './guard'
import { askNotice, escalationNotice, type Parties, replyNotice, stopText, stuckText } from './notice'
import type { Store } from './store'

export interface AskLimits {
  perHour: number
  expiryMs: number
}

export interface Asking {
  store: Store
  seal: Seal
  bots: Bots
  sessions: Sessions
  turns: Turns
  notify(): Notify | undefined
  limits: AskLimits
}

type Sending = Extract<Outgoing, { kind: 'send' }>

const OUTSIDE = "Only sand's own threads and bots ask bots. Use bot_send, which waits for the reply"

const FORGED = "This turn holds an envelope sand didn't sign, so it can't reach other bots"

const USER = 'the user'

const userText = (entry: Entry) =>
  entry.type === 'message' && (entry.data as Message).role === 'user' ? [promptText(entry.data as Message)] : []

export const createAsks = (ctx: Context, { store, seal, bots, sessions, turns, notify, limits }: Asking) => {
  let timer: ReturnType<typeof setTimeout> | undefined

  const labelOf = (party: string) => {
    const bot = bots.get(party)
    return bot ? botName(bot) : sessions.open(party)?.title || 'A thread'
  }

  const partiesOf = (link: Link): Parties => ({ asker: labelOf(link.sender), target: labelOf(link.target) })

  const lineage = (id: string): Session[] => {
    const session = sessions.open(id)
    if (!session) return []
    return [session, ...(session.parent ? lineage(session.parent) : [])]
  }

  const turnTexts = (session: Session) => {
    const turn = turns.current(session)
    if (!turn) return []
    return session.path().filter(entry => entry.turn === turn.id).flatMap(userText)
  }

  const heldBy = (actor: Actor): Held => seal.held(lineage(actor.id).flatMap(turnTexts))

  const linkOf = (actor: Actor, sender: string, target: string, parent: Envelope | undefined): Link => ({
    id: uuid(),
    trace: parent?.trace ?? uuid(),
    hop: (parent?.hop ?? 0) + 1,
    asker: actor.id,
    sender,
    target,
    created: Date.now(),
  })

  const priorityOf = ({ sender, target }: Link): Priority => {
    const from = bots.get(sender)
    const to = bots.get(target)
    return from && to ? messagePriority(from, to) : 'ask'
  }

  const deliver = async (to: string, prompt: string, label: string, clientRequestId: string, priority: Priority) => {
    const session = sessions.open(to)
    return session && turns.send(session, { prompt, label, origin: 'bot', priority, clientRequestId })
  }

  const escalate = async (link: Link, text: string, stop: Stop) => {
    const parties = partiesOf(link)
    const sender = bots.get(link.sender)
    const lead = sender?.parent ? bots.get(sender.parent) : undefined
    if (lead) {
      const token = seal.seal({ id: link.id, trace: link.trace, hop: 0 })
      await deliver(lead.id, escalationNotice(link, text, stop, parties, token), `${parties.asker} is stuck`, `escalate:${link.id}`, 'lead')
      return botName(lead)
    }
    const source = sender ? { owner: 'bot' as const, id: sender.id } : { owner: 'thread' as const, id: link.asker }
    await notify()?.routeAttention(source, { kind: 'needs', title: `${parties.asker} is stuck`, text: stuckText(text, stop, parties) })
    return USER
  }

  const stopped = async (link: Link, text: string, stop: Stop) => `${stopText(stop)}. It went to ${await escalate(link, text, stop)} instead.`

  const expireOne = async (ask: Ask) => {
    if (store.close(ask.id, 'expired')) await escalate(ask, ask.question, 'expired')
  }

  const expire = async () => {
    try {
      for (const ask of store.due(Date.now())) await expireOne(ask).catch(error => ctx.report(error))
    } finally {
      arm()
    }
  }

  const arm = () => {
    clearTimeout(timer)
    const next = store.next()
    if (next === undefined) return
    timer = setTimeout(() => void expire().catch(error => ctx.report(error)), Math.max(0, next - Date.now()))
  }

  const drafted = (actor: Actor, { to, ...request }: InputOf<typeof botAsk>): Ask => {
    const target = bots.get(to)
    if (!target) throw new Error(`No bot ${to}`)
    const sender = bots.acting(actor)
    const problem = messageProblem(sender, target)
    if (problem) throw new Error(problem)
    const held = heldBy(actor)
    if (held.kind === 'forged') throw new Error(FORGED)
    const link = linkOf(actor, sender?.id ?? actor.id, target.id, held.kind === 'held' ? held.envelope : undefined)
    const question = withoutEnvelopes(request.question)
    const context = withoutEnvelopes(request.context ?? '')
    return { ...link, question, context, status: 'open', expires: link.created + limits.expiryMs }
  }

  const refuse = async (ask: Ask, stop: Stop): Promise<never> => {
    store.save({ ...ask, status: 'escalated' })
    throw new Error(`Not asked: ${await stopped(ask, ask.question, stop)}`)
  }

  const payerHold = ({ sender }: Ask) => {
    const payer = bots.get(sender)
    return payer?.hold && (payer.limit?.reason ?? `${botName(payer)} is paused`)
  }

  const billOwnTurn = (sent: SendResult | undefined, { id, sender }: Ask) => {
    if (!bots.get(sender)) return
    if (sent?.disposition === 'started') bots.billTurn(sent.turn, sender)
    if (sent?.disposition === 'queued') store.queued(id, sent.pending)
  }

  const ask = async (request: InputOf<typeof botAsk>, actor: Actor | undefined) => {
    if (!actor) throw new Error(OUTSIDE)
    const drafting = drafted(actor, request)
    const stop = breach(store, drafting, limits.perHour)
    if (stop) return refuse(drafting, stop)
    const hold = payerHold(drafting)
    if (hold) throw new Error(`Not asked: ${hold}`)
    store.save(drafting)
    arm()
    const parties = partiesOf(drafting)
    billOwnTurn(await deliver(drafting.target, askNotice(drafting, parties, seal.seal(drafting)), `${parties.asker} asks`, `ask:${drafting.id}`, priorityOf(drafting)), drafting)
    return drafting
  }

  const reply = async ({ ask: id, ...request }: InputOf<typeof botReply>, actor: Actor | undefined) => {
    if (!actor) throw new Error(OUTSIDE)
    const asked = store.get(id)
    if (!asked) throw new Error(`No ask ${id}`)
    if (bots.acting(actor)?.id !== asked.target) throw new Error(`Ask ${id} is for ${labelOf(asked.target)}`)
    if (asked.status !== 'open') throw new Error(`Ask ${id} is already ${asked.status}`)
    const answer = withoutEnvelopes(request.answer)
    store.close(id, 'answered', answer)
    arm()
    const parties = partiesOf(asked)
    await deliver(asked.asker, replyNotice(asked, answer, parties, seal.seal(asked)), `${parties.target} answered`, `reply:${id}`, priorityOf(asked))
    return { ...asked, status: 'answered' as const, answer }
  }

  const cleaned = (message: Sending): Sending => ({
    ...message,
    prompt: promptContent(message.prompt).map(part => (part.type === 'text' ? { ...part, text: withoutEnvelopes(part.text) } : part)),
  })

  const stamped = (message: Sending, link: Link): Sending => ({ ...message, prompt: [...promptContent(message.prompt), { type: 'text', text: envelopeTag(seal.seal(link)) }] })

  const pass = async (message: Sending, actor: Actor, to: string): Promise<Outgoing | undefined> => {
    if (!bots.get(to)) return undefined
    const clean = cleaned(message)
    const sender = bots.acting(actor)
    if (!sender) return clean
    const held = heldBy(actor)
    if (held.kind === 'forged') return { kind: 'refused', reason: FORGED }
    const link = linkOf(actor, sender.id, to, held.kind === 'held' ? held.envelope : undefined)
    const stop = breach(store, link, limits.perHour)
    if (stop) return { kind: 'refused', reason: `Not sent: ${await stopped(link, promptLabel(clean.prompt), stop)}` }
    store.passed(link)
    return stamped(clean, link)
  }

  ctx.on(turnStart, (session, _prompt, { id, pending }) => {
    const asked = pending && store.fromPending(session.id, pending)
    if (asked && bots.get(asked.sender)) bots.billTurn(id, asked.sender)
  })

  ctx.effect(() => {
    void expire().catch(error => ctx.report(error))
    return () => clearTimeout(timer)
  })

  return { ask, reply, pass }
}
