import { notificationText, type Sessions, threadLinkNote } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { HostChannel } from '@sand/host-runtimes/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'
import type { Turns } from '@sand/turns-contract/contract'
import { uuid } from '@sand/util'
import { type Moment, moments, type Notify, notifySend, type Push } from '../contract'

export interface AttentionDeps {
  host: HostChannel
  orchestrator(): Orchestrator | undefined
  sessions(): Sessions | undefined
  turns(): Turns | undefined
}

interface Team {
  member: ConversationRef
  name: string
  lead: ConversationRef
  source: ConversationRef
}

const GUIDE = 'Team Leads never reach the user. Handle this within your own permissions, or tell the user, naming the Team Lead and what it needs.'

const linkOf = ({ owner, id }: ConversationRef): Pick<Push, 'thread' | 'bot' | 'project'> =>
  owner === 'thread' ? { thread: id } : owner === 'bot' ? { bot: id } : { project: id }

const pushOf = ({ kind, title, text }: Moment, source: ConversationRef | undefined): Push => ({ kind, title, text, ...(source && linkOf(source)) })

const escalation = ({ member, name, source }: Team, moment: Moment) =>
  notificationText({
    from: member.owner,
    id: member.id,
    kind: 'team lead',
    label: `${name}: ${moment.title}`,
    status: moments[moment.kind].label,
    at: Date.now(),
    result: [`Team Lead ${name}: ${moment.text}`, moment.leadNote, GUIDE].filter(Boolean).join('\n\n'),
    ...(source.owner === 'thread' && { link: threadLinkNote(source.id, moment.title) }),
  })

export const createAttention = ({ host, orchestrator, sessions, turns }: AttentionDeps): Notify => {
  const teamOf = (source: ConversationRef): Team | undefined => {
    const found = orchestrator()
    if (!found) return undefined
    const member = found.actingOf(source) ?? source
    const lead = found.parentOf(member)
    if (!lead) return undefined
    const name = found.label(member) || sessions()?.open(member.id)?.title || member.id
    return { member, name, lead, source }
  }

  const escalate = async (team: Team, moment: Moment) => {
    const chat = sessions()?.open(team.lead.id)
    const found = turns()
    if (!chat || !found) throw new Error(`Couldn't tell the Project Lead of ${team.name} about “${moment.title}”`)
    await found.send(chat, { prompt: escalation(team, moment), origin: 'agent', priority: 'lead', label: `${team.name}: ${moment.title}`, clientRequestId: `attention:${uuid()}` })
  }

  return {
    async routeAttention(source, moment) {
      const team = source && teamOf(source)
      if (team) return escalate(team, moment)
      await host.call(notifySend, pushOf(moment, source))
    },
  }
}
