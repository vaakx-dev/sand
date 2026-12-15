import type { AgentRole, AgentStatus, AgentSummary } from '@sand/agents/contract'
import type { ClientDevServer, DevServers } from '@sand/dev-servers/contract'
import type { Jobs, WireJob } from '@sand/jobs/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'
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
  waiting?: string
  activeDescendants?: number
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
    activeAgents.push({
      id,
      name: node.name,
      role: node.role,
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

export { collectActivity, type ActivityDeps, type ActiveAgentItem, type RunningJob, type RunningServer }
