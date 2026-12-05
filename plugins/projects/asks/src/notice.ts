import { notificationText } from '@sand/chats/contract'
import { timestamp } from '@sand/util'
import type { Ask, Link } from './contract'
import { envelopeTag } from './envelope'
import { MAX_HOPS, MAX_ROUNDS, type Stop } from './guard'

interface Parties {
  asker: string
  target: string
}

const STOP_TEXT: Record<Stop, string> = {
  hops: `it would be more than ${MAX_HOPS} agents deep`,
  rounds: `the two had already reached each other ${MAX_ROUNDS} times in this chain`,
  rate: 'the two reached their hourly limit',
  expired: 'no answer came in time',
}

const stopText = (stop: Stop) => STOP_TEXT[stop]

const askNotice = (ask: Ask, { asker }: Parties, token: string) =>
  notificationText({
    from: 'ask',
    id: ask.id,
    kind: 'ask',
    label: `${asker} asks`,
    status: 'open',
    at: ask.created,
    result: [ask.question, ...(ask.context ? [`Context: ${ask.context}`] : []), `Answer with project_reply by ${timestamp(ask.expires)}.`, envelopeTag(token)].join('\n\n'),
  })

const replyNotice = (ask: Ask, answer: string, { target }: Parties, token: string) =>
  notificationText({
    from: 'ask',
    id: ask.id,
    kind: 'answer',
    label: `${target} answered`,
    status: 'answered',
    at: Date.now(),
    result: [`You asked: ${ask.question}`, answer, envelopeTag(token)].join('\n\n'),
  })

const stuckText = (text: string, stop: Stop, { asker, target }: Parties) => `${asker} to ${target}: ${text}\n\nIt stopped because ${stopText(stop)}.`

const escalationNotice = (link: Link, text: string, stop: Stop, parties: Parties, token: string) =>
  notificationText({
    from: 'ask',
    id: link.id,
    kind: 'escalation',
    label: `${parties.asker} is stuck`,
    status: 'escalated',
    at: Date.now(),
    result: [`${stuckText(text, stop, parties)} Settle this before other work: answer it, or sort it out with them.`, envelopeTag(token)].join('\n\n'),
  })

export { askNotice, escalationNotice, replyNotice, stopText, stuckText, type Parties }
