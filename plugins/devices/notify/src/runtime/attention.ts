import { botName, type Bots, type BotSummary } from '@sand/bots/contract'
import { notificationText, type Sessions, threadLinkNote } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { HostChannel } from '@sand/host-runtimes/contract'
import type { Turns } from '@sand/turns-contract/contract'
import { uuid } from '@sand/util'
import { type Moment, moments, type Notify, notifySend, type Push } from '../contract'

export interface AttentionDeps {
  host: HostChannel
  bots(): Bots | undefined
  sessions(): Sessions | undefined
  turns(): Turns | undefined
}

interface Team {
  member: BotSummary
  lead: string
  source: ConversationRef
}

const GUIDE = 'Team Leads never reach the user. Handle this within your own permissions, or tell the user, naming the Team Lead and what it needs.'

const linkOf = ({ owner, id }: ConversationRef) => (owner === 'thread' ? { thread: id } : { bot: id })

const pushOf = ({ kind, title, text }: Moment, source: ConversationRef | undefined): Push => ({ kind, title, text, ...(source && linkOf(source)) })

const charterOf = ({ domain }: BotSummary) => (domain ? ` (${domain})` : '')

const escalation = ({ member, source }: Team, moment: Moment) =>
  notificationText({
    from: 'bot',
    id: member.id,
    kind: 'team lead',
    label: `${botName(member)}: ${moment.title}`,
    status: moments[moment.kind].label,
    at: Date.now(),
    result: [`Team Lead ${botName(member)}${charterOf(member)}: ${moment.text}`, moment.leadNote, GUIDE].filter(Boolean).join('\n\n'),
    ...(source.owner === 'thread' && { link: threadLinkNote(source.id, moment.title) }),
  })

export const createAttention = ({ host, bots, sessions, turns }: AttentionDeps): Notify => {
  const teamOf = (source: ConversationRef): Team | undefined => {
    const member = bots()?.acting(source)
    return member?.parent ? { member, lead: member.parent, source } : undefined
  }

  const escalate = async (team: Team, moment: Moment) => {
    const chat = sessions()?.open(team.lead)
    const found = turns()
    if (!chat || !found) throw new Error(`Couldn't tell the Project Lead of ${botName(team.member)} about “${moment.title}”`)
    await found.send(chat, { prompt: escalation(team, moment), origin: 'agent', priority: 'lead', label: `${botName(team.member)}: ${moment.title}`, clientRequestId: `attention:${uuid()}` })
  }

  return {
    async routeAttention(source, moment) {
      const team = source && teamOf(source)
      if (team) return escalate(team, moment)
      await host.call(notifySend, pushOf(moment, source))
    },
  }
}
