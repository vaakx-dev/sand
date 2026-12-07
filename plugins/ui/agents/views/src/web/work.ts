import type { AgentRole, AgentSummary } from '@sand/agents/contract'
import type { FaceState, IconName, Kit } from '@sand/ui-kit/contract'
import type { Status } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'
import type { Thread } from '@sand/web-client/contract'
import { span } from '@vaakx-dev/vrui'

const agentRoute = 'bot'

type AgentChat = Pick<Thread, 'waiting' | 'childWaiting'>
type ActivityKind = 'working' | 'internal' | 'subagent' | 'job'
type ActivityTone = 'info' | 'success' | 'warning'

interface ActivityChip {
  kind: ActivityKind
  icon: IconName
  label: string
  tone: ActivityTone
}

const CHIP_DOTS: Record<ActivityTone, string> = {
  info: 'bg-neutral-100',
  success: 'bg-neutral-100',
  warning: 'bg-neutral-600',
}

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
  return (
    agent.status === 'working' ||
    (agent.activeInternal ?? 0) > 0 ||
    (agent.activeSubagents ?? 0) > 0 ||
    (agent.activeJobs ?? 0) > 0 ||
    (agent.activeDescendants ?? 0) > 0 ||
    workingChildren(agent).length > 0
  )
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

function waitingLine(agent: AgentSummary) {
  const asking = waitingName(agent)
  if (asking) return `${asking} needs you`
  const waitingCount = agent.waitingDescendants ?? 0
  if (waitingCount > 0) return `${plural(waitingCount, 'agent')} ${waitingCount === 1 ? 'needs' : 'need'} you`
  return undefined
}

function activityChips(agent: AgentSummary): ActivityChip[] {
  const chips: ActivityChip[] = []
  if (agent.status === 'working') chips.push({ kind: 'working', icon: 'working', label: 'Working', tone: 'info' })
  const internalCount = agent.activeInternal ?? 0
  if (internalCount > 0) chips.push({ kind: 'internal', icon: 'bot', label: plural(internalCount, 'bot'), tone: 'info' })
  const subagentCount = agent.activeSubagents ?? 0
  if (subagentCount > 0) chips.push({ kind: 'subagent', icon: 'sparkles', label: plural(subagentCount, 'sub'), tone: 'success' })
  const jobCount = agent.activeJobs ?? 0
  if (jobCount > 0) chips.push({ kind: 'job', icon: 'term', label: plural(jobCount, 'job'), tone: 'warning' })
  return chips
}

function activityChipView(kit: Kit, chip: ActivityChip): HTMLElement {
  return span(
    { class: 'ui-pill ui-metric inline-flex shrink-0 items-center gap-1.5 bg-neutral-800 px-1.5 py-1 text-xs leading-none whitespace-nowrap text-neutral-400' },
    span({ class: ['ui-status-dot shrink-0', CHIP_DOTS[chip.tone]] }),
    kit.icon(chip.icon, 'xs'),
    chip.label,
  )
}

function activityChipsView(kit: Kit, chips: ActivityChip[]): HTMLElement {
  return span({ class: 'inline-flex min-w-0 flex-wrap items-center gap-1' }, ...chips.map(chip => activityChipView(kit, chip)))
}

function statusLine(agent: AgentSummary) {
  const asking = waitingLine(agent)
  if (asking) return asking
  const chips = activityChips(agent)
  if (chips.length) return chips.map(chip => chip.label).join(' · ')
  if (agent.status === 'failed') return 'Failed'
  return lastText(agent)
}

function heldText({ hold, limit }: Pick<AgentSummary, 'hold' | 'limit'>) {
  if (hold === 'paused') return 'Paused'
  return limit?.stops ? 'At limit' : undefined
}

export {
  activityChips,
  activityChipsView,
  agentName,
  agentRoute,
  botStatus,
  faceStateOf,
  heldText,
  statusLine,
  waitingLine,
  working,
  workingSince,
  type ActivityChip,
  type ActivityKind,
  type ActivityTone,
}
