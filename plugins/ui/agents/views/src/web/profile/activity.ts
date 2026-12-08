import type { AgentRole, AgentStatus, AgentSummary, BotColor } from '@sand/agents/contract'
import type { ClientDevServer, DevServers } from '@sand/dev-servers/contract'
import type { Jobs, WireJob } from '@sand/jobs/contract'
import type { FaceState } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'
import { threadRouteKind } from '@sand/web-client/contract'
import { derive, div, list, onInterval, sig, span, type Child, type Sig } from '@vaakx-dev/vrui'
import type { Parts } from '../parts'
import { agentName } from '../work'

interface RunningServer {
  server: ClientDevServer
  title: string
  ownerName: string
  detail: string
}

interface RunningJob {
  job: WireJob
  title: string
  ownerName: string
}

interface ActiveAgentItem {
  id: string
  name: string
  role: AgentRole
  color?: BotColor
  faceState?: FaceState
  statusText: string
}

interface ActivitySnapshot {
  servers: RunningServer[]
  jobs: RunningJob[]
  activeAgents: ActiveAgentItem[]
  runningCount: number
}

interface ActivityInput {
  rootId: string
  agents: readonly AgentSummary[]
  servers: readonly ClientDevServer[]
  jobs: readonly WireJob[]
}

interface AgentNode {
  id: string
  name: string
  role: AgentRole
  status: AgentStatus
  color?: BotColor
  waiting?: string
  activeDescendants?: number
}

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

function collectNodes(agents: readonly AgentSummary[], rootId: string) {
  const ids = new Set<string>([rootId])
  const nodes = new Map<string, AgentNode>()
  const byId = new Map<string, AgentSummary>()
  const byParent = new Map<string, AgentSummary[]>()

  for (const agent of agents) {
    byId.set(agent.id, agent)
    if (agent.id === rootId) {
      nodes.set(agent.id, {
        id: agent.id,
        name: agentName(agent),
        role: agent.role,
        status: agent.status,
        color: agent.color,
        waiting: agent.waiting,
        activeDescendants: agent.activeDescendants,
      })
    }
    if (agent.parent) {
      const group = byParent.get(agent.parent) ?? []
      group.push(agent)
      byParent.set(agent.parent, group)
    }
  }

  const queue: string[] = [rootId]
  while (queue.length > 0) {
    const parentId = queue.shift()!
    const parentSummary = byId.get(parentId)
    for (const child of byParent.get(parentId) ?? []) {
      if (ids.has(child.id)) continue
      ids.add(child.id)
      nodes.set(child.id, {
        id: child.id,
        name: agentName(child),
        role: child.role,
        status: child.status,
        color: child.color,
        waiting: child.waiting,
        activeDescendants: child.activeDescendants,
      })
      queue.push(child.id)
    }
    for (const child of parentSummary?.activeChildren ?? []) {
      if (!ids.has(child.id)) {
        ids.add(child.id)
        nodes.set(child.id, {
          id: child.id,
          name: agentName(child),
          role: child.role,
          status: child.status,
          color: child.color,
          waiting: child.waiting,
          activeDescendants: child.activeDescendants,
        })
        queue.push(child.id)
      }
      for (const nested of child.activeDescendantList ?? []) {
        if (ids.has(nested.id)) continue
        ids.add(nested.id)
        nodes.set(nested.id, {
          id: nested.id,
          name: agentName(nested),
          role: nested.role,
          status: nested.status,
          waiting: nested.waiting,
        })
      }
    }
  }

  return { ids, nodes }
}

function serverTitle(server: ClientDevServer) {
  const trimmed = server.name.trim()
  return trimmed || `localhost:${server.port}`
}

function serverDetail(server: ClientDevServer, title: string) {
  const address = `localhost:${server.port}`
  return title === address ? server.command : address
}

function agentStatusText(node: AgentNode, serversCount: number, jobsCount: number) {
  const pieces: string[] = []
  if (node.status === 'waiting' || node.waiting) pieces.push('Waiting for you')
  else if (node.status === 'working' || (node.activeDescendants ?? 0) > 0) pieces.push('Working')
  if (serversCount > 0) pieces.push(plural(serversCount, 'server'))
  if (jobsCount > 0) pieces.push(plural(jobsCount, 'job'))
  return pieces.join(' · ')
}

function collectActivity({ rootId, agents, servers, jobs }: ActivityInput): ActivitySnapshot {
  const { ids, nodes } = collectNodes(agents, rootId)
  const ownerNameOf = (sessionId: string) => nodes.get(sessionId)?.name ?? 'Session'

  const serverCounts = new Map<string, number>()
  const jobCounts = new Map<string, number>()

  const runningServers: RunningServer[] = servers
    .filter(server => ids.has(server.session))
    .map(server => {
      serverCounts.set(server.session, (serverCounts.get(server.session) ?? 0) + 1)
      const title = serverTitle(server)
      return { server, title, ownerName: ownerNameOf(server.session), detail: serverDetail(server, title) }
    })

  const runningJobs: RunningJob[] = jobs
    .filter(job => job.status === 'running' && ids.has(job.parent))
    .map(job => {
      jobCounts.set(job.parent, (jobCounts.get(job.parent) ?? 0) + 1)
      return { job, title: job.label.trim() || job.command, ownerName: ownerNameOf(job.parent) }
    })

  const activeAgents: ActiveAgentItem[] = []
  for (const [id, node] of nodes) {
    if (id === rootId) continue
    const ownedServers = serverCounts.get(id) ?? 0
    const ownedJobs = jobCounts.get(id) ?? 0
    const working = node.status === 'working' || node.status === 'waiting' || (node.activeDescendants ?? 0) > 0
    if (!working && ownedServers === 0 && ownedJobs === 0) continue
    const faceState: FaceState | undefined = node.status === 'waiting' ? 'waiting' : node.status === 'working' ? 'running' : undefined
    activeAgents.push({
      id,
      name: node.name,
      role: node.role,
      color: node.color,
      faceState,
      statusText: agentStatusText(node, ownedServers, ownedJobs),
    })
  }

  return {
    servers: runningServers,
    jobs: runningJobs,
    activeAgents,
    runningCount: runningServers.length + runningJobs.length,
  }
}

interface ActivityDeps {
  parts: Parts
  servers(): DevServers | undefined
  jobs(): Jobs | undefined
  read(subject: Subject): ActivitySnapshot
}

interface ActivityRowOptions {
  lead: Child
  title: () => string
  meta: () => string
  trailing: Child
  metaTone?: 'text' | 'metric'
}

function activityRow({ lead, title, meta, trailing, metaTone = 'text' }: ActivityRowOptions) {
  const metaClass = metaTone === 'metric' ? 'ui-metric truncate text-xs text-neutral-400' : 'truncate text-xs text-neutral-400'
  return div(
    { class: 'flex min-w-0 items-center gap-2 px-2 py-1.5' },
    lead,
    div(
      { class: 'flex min-w-0 flex-1 flex-col gap-px' },
      span({ class: 'truncate text-sm font-medium text-neutral-100' }, title),
      span({ class: metaClass }, meta),
    ),
    trailing,
  )
}

function serverRow(deps: ActivityDeps, item: Sig<RunningServer>) {
  const { kit } = deps.parts.ctx
  const open = () => deps.servers()?.open(item.get().server)
  const stop = () => deps.servers()?.stop(item.get().server)
  return activityRow({
    lead: span({ class: 'inline-flex shrink-0 text-neutral-400' }, kit.icon('globe', 'sm')),
    title: () => item.get().title,
    meta: () => `Owner: ${item.get().ownerName}${item.get().detail ? ` · ${item.get().detail}` : ''}`,
    trailing: div(
      { class: 'flex shrink-0 items-center gap-1' },
      kit.iconButton({ size: 'sm', title: 'Open', 'aria-label': () => `Open ${item.get().title}`, onClick: open }, kit.icon('external', 'sm')),
      kit.iconButton({ size: 'sm', title: 'Stop', 'aria-label': () => `Stop ${item.get().title}`, onClick: stop }, kit.icon('stop', 'sm')),
    ),
  })
}

function jobRow(deps: ActivityDeps, item: Sig<RunningJob>, now: Sig<number>) {
  const { kit } = deps.parts.ctx
  const stop = () => void deps.parts.toasts.attempt(`Couldn’t stop ${item.get().title}`, () => deps.jobs()?.cancel(item.get().job.id) ?? Promise.resolve())
  return activityRow({
    lead: span({ class: 'inline-flex shrink-0 text-neutral-400' }, kit.icon('term', 'sm')),
    title: () => item.get().title,
    meta: () => `Owner: ${item.get().ownerName} · ${formatElapsed(now.get() - item.get().job.started)}`,
    metaTone: 'metric',
    trailing: kit.iconButton({ size: 'sm', title: 'Stop', 'aria-label': () => `Stop ${item.get().title}`, onClick: stop }, kit.icon('stop', 'sm')),
  })
}

function runningActivityView(deps: ActivityDeps, subject: () => Subject) {
  const { kit } = deps.parts.ctx
  const now = sig(Date.now())
  const snapshot = derive(() => deps.read(subject()))
  const servers = derive(() => snapshot.get().servers)
  const jobs = derive(() => snapshot.get().jobs)

  return div(
    { class: 'flex min-w-0 flex-col', onMount: () => onInterval(() => now.set(Date.now()), 5_000) },
    kit.cardCaption('Running servers & jobs'),
    div(
      { class: 'ui-divider-list flex min-w-0 flex-col' },
      list(
        servers,
        entry => `${entry.server.device}:${entry.server.port}:${entry.server.pid}`,
        entry => serverRow(deps, entry),
        div({ class: 'contents' }),
      ),
      list(
        jobs,
        entry => entry.job.id,
        entry => jobRow(deps, entry, now),
        div({ class: 'contents' }),
      ),
    ),
  )
}

function activeAgentRow(parts: Parts, item: Sig<ActiveAgentItem>) {
  const { kit, shell } = parts.ctx
  const open = () => {
    const agent = item.get()
    if (agent.role === 'sub' || agent.role === 'thread') shell.open({ kind: threadRouteKind, id: agent.id })
    else parts.open(agent.id)
  }
  const lead = () => {
    const agent = item.get()
    if (agent.role === 'sub') return span({ class: 'inline-flex shrink-0 text-neutral-400' }, kit.icon('sparkles', 'sm'))
    return kit.botFace(agent.id, agent.color ?? 'amber', 16, agent.faceState ? { state: agent.faceState } : undefined)
  }
  return activityRow({
    lead: lead(),
    title: () => item.get().name,
    meta: () => item.get().statusText,
    trailing: kit.secondaryAction({ size: 'sm', 'aria-label': () => `Open ${item.get().name}`, onClick: open }, 'Open'),
  })
}

function activeAgentsView(deps: ActivityDeps, subject: () => Subject) {
  const agents = derive(() => deps.read(subject()).activeAgents)
  return div(
    { class: 'flex min-w-0 flex-col' },
    deps.parts.ctx.kit.cardCaption('Active agents'),
    list(
      agents,
      agent => agent.id,
      agent => activeAgentRow(deps.parts, agent),
      div({ class: 'ui-divider-list flex min-w-0 flex-col' }),
    ),
  )
}

export {
  activeAgentsView,
  collectActivity,
  formatElapsed,
  runningActivityView,
  type ActiveAgentItem,
  type ActivityDeps,
  type ActivityInput,
  type ActivitySnapshot,
  type RunningJob,
  type RunningServer,
}
