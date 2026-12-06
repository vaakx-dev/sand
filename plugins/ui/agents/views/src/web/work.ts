import type { AgentRole, AgentSummary } from '@sand/agents/contract'
import type { FaceState } from '@sand/ui-kit/contract'
import type { Status } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'
import type { Thread } from '@sand/web-client/contract'

const agentRoute = 'bot'

type AgentChat = Pick<Thread, 'waiting' | 'childWaiting'>

function agentName(agent: { name?: string; role?: AgentRole }) {
  const trimmed = agent.name?.trim()
  if (trimmed) return trimmed
  if (agent.role === 'project') return 'Project'
  if (agent.role === 'internal') return 'Internal agent'
  return 'Bot'
}

function workingChildren(agent: AgentSummary) {
  return agent.activeChildren.filter(child => child.status === 'working' || (child.activeDescendants ?? 0) > 0)
}

function waitingChild(agent: AgentSummary) {
  return agent.activeChildren.find(child => child.status === 'waiting' || (child.waitingDescendants ?? 0) > 0)
}

function waitingName(agent: AgentSummary) {
  const direct = agent.activeChildren.find(child => child.status === 'waiting')
  if (direct) return direct.name
  for (const child of agent.activeChildren) {
    const nested = child.activeDescendantList?.find(item => item.status === 'waiting' || item.waiting !== undefined)
    if (nested) return nested.name
    if ((child.waitingDescendants ?? 0) > 0) return child.name
  }
  return undefined
}

function replyStart(agent: AgentSummary) {
  return agent.status === 'working' && agent.last ? [agent.last.at] : []
}

function childStarts(agent: AgentSummary) {
  return workingChildren(agent).map(child => child.updated || child.created)
}

function working(agent: AgentSummary) {
  return agent.status === 'working' || (agent.activeDescendants ?? 0) > 0 || workingChildren(agent).length > 0
}

function workingSince(agent: AgentSummary) {
  if (agent.busySince !== undefined) return agent.busySince
  const starts = [...replyStart(agent), ...childStarts(agent)]
  return starts.length ? Math.min(...starts) : undefined
}

function waiting(agent: AgentSummary, chat?: AgentChat) {
  return (
    agent.status === 'waiting' ||
    (agent.waitingDescendants ?? 0) > 0 ||
    Boolean(chat?.waiting || chat?.childWaiting) ||
    Boolean(waitingChild(agent))
  )
}

function botStatus(agent: AgentSummary, chat?: AgentChat): Status | undefined {
  if (waiting(agent, chat)) return 'waiting'
  return working(agent) ? 'running' : undefined
}

function faceStateOf(agent: AgentSummary, chat?: AgentChat): FaceState | undefined {
  const status = botStatus(agent, chat)
  return status === 'running' || status === 'waiting' ? status : undefined
}

function lastText(agent: AgentSummary) {
  return (agent.last?.gist ?? agent.last?.text)?.trim() || undefined
}

function statusLine(agent: AgentSummary) {
  const asking = waitingName(agent)
  if (asking) return `${asking} needs you`
  const waitingCount = agent.waitingDescendants ?? 0
  if (waitingCount > 0) return `${plural(waitingCount, 'agent')} ${waitingCount === 1 ? 'needs' : 'need'} you`
  const busy = agent.activeDescendants ?? workingChildren(agent).length
  if (busy > 0) return `${plural(busy, 'agent')} working`
  if (agent.status === 'working') return 'Working'
  if (agent.status === 'failed') return 'Failed'
  return lastText(agent)
}

function heldText({ hold, limit }: Pick<AgentSummary, 'hold' | 'limit'>) {
  if (hold === 'paused') return 'Paused'
  return limit?.stops ? 'At limit' : undefined
}

export { agentName, agentRoute, botStatus, faceStateOf, heldText, statusLine, working, workingSince }
