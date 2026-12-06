import { type AgentRole, type Agents, isTopLevel } from '@sand/agents/contract'
import { notificationText, type Sessions, threadLinkNote } from '@sand/chats/contract'
import type { ConversationRef, Engine } from '@sand/engine/contract'
import type { HostChannel } from '@sand/host-runtimes/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'
import type { Turns } from '@sand/turns-contract/contract'
import { uuid } from '@sand/util'
import { type Moment, moments, type Notify, notifySend, type Push, type TopLevelAgentRef } from '../contract'

interface AttentionDeps {
  host: Pick<HostChannel, 'call'>
  agents?(): Agents | undefined
  engine?(): Engine | undefined
  orchestrator(): Orchestrator | undefined
  sessions(): Sessions | undefined
  turns(): Turns | undefined
}

interface LeadTarget {
  parentId: string
  fromChildId: string
  childName: string
  fromOwner: ConversationRef['owner']
  childLink?: string
}

interface AttentionService extends Notify {
  routeAgent(source: { agentId: string; role: AgentRole } | undefined, moment: Moment): Promise<void>
}

const GUIDE = 'Child agents never reach the user directly. Handle this within your own permissions, or escalate to the user yourself naming the child agent and what it needs.'

function pushOf({ kind, title, text }: Moment, source: TopLevelAgentRef | undefined): Push {
  if (!source) return { kind, title, text }
  return { kind, title, text, agentId: source.agentId, role: source.role }
}

function escalationText(target: LeadTarget, moment: Moment) {
  return notificationText({
    from: target.fromOwner,
    id: target.fromChildId,
    kind: 'child agent',
    label: `${target.childName}: ${moment.title}`,
    status: moments[moment.kind].label,
    at: Date.now(),
    result: [`Child agent ${target.childName} (fromChildId: ${target.fromChildId}): ${moment.text}`, moment.leadNote, GUIDE].filter(Boolean).join('\n\n'),
    ...(target.childLink && { link: target.childLink }),
  })
}

function createAttention({ host, agents, engine, orchestrator, sessions, turns }: AttentionDeps): AttentionService {
  function nameOf(id: string, fallbackOwner: ConversationRef['owner']) {
    const listed = agents?.()?.get(id)?.name
    if (listed) return listed
    const labeled = orchestrator()?.label({ owner: fallbackOwner, id })
    if (labeled) return labeled
    return sessions()?.open(id)?.title || id
  }

  function effectiveRole(agentId: string, claimed: AgentRole): AgentRole {
    const listed = agents?.()?.get(agentId)
    if (listed) return listed.role
    const session = sessions()?.open(agentId)
    if (session) {
      const resolved = engine?.()?.agentOf(session)
      if (resolved) return resolved.role
      if (session.kind === 'agent') return 'sub'
    }
    return claimed
  }

  function leadTargetOf(agentId: string, role: AgentRole, title: string): LeadTarget | undefined {
    const found = orchestrator()
    if (!found) return undefined
    const owner: ConversationRef['owner'] = role === 'bot' || role === 'project' ? role : 'thread'
    const ref: ConversationRef = { owner, id: agentId }
    const member = found.actingOf(ref) ?? ref
    const lead = found.parentOf(member)
    if (!lead) return undefined
    return {
      parentId: lead.id,
      fromChildId: agentId,
      childName: nameOf(member.id, member.owner),
      fromOwner: member.owner,
      ...(ref.owner === 'thread' && { childLink: threadLinkNote(ref.id, title) }),
    }
  }

  async function escalateToLead(target: LeadTarget, moment: Moment) {
    const chat = sessions()?.open(target.parentId)
    const runner = turns()
    if (!chat || !runner) return
    await runner.send(chat, {
      prompt: escalationText(target, moment),
      origin: 'agent',
      priority: 'lead',
      label: `${target.childName}: ${moment.title}`,
      clientRequestId: `attention:${uuid()}`,
    })
  }

  async function routeAgent(source: { agentId: string; role: AgentRole } | undefined, moment: Moment) {
    if (!source) {
      await host.call(notifySend, pushOf(moment, undefined))
      return
    }

    const actualRole = effectiveRole(source.agentId, source.role)
    if (moment.leadNote) {
      const leadTarget = leadTargetOf(source.agentId, actualRole, moment.title)
      if (leadTarget) {
        await escalateToLead(leadTarget, moment)
        return
      }
    }

    if (!isTopLevel(actualRole)) return

    const topLevel: TopLevelAgentRef = { agentId: source.agentId, role: actualRole }
    await host.call(notifySend, pushOf(moment, topLevel))
  }

  return {
    routeAttention: (source, moment) => routeAgent(source, moment),
    routeAgent,
  }
}

export { createAttention, type AttentionDeps, type AttentionService }
