import type { ThreadView } from '@sand/chat/contract'
import type { ProjectMemoryPanel } from '@sand/panel-memory/contract'
import type { ProjectAgentSummary, ProjectJob } from '@sand/projects/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { Derive } from '@vaakx-dev/vrui'
import type { ProjectView } from '../contract'
import type { ProjectsContext } from './context'
import type { ProjectStore } from './store'

interface Parts {
  ctx: ProjectsContext
  store: ProjectStore
  toasts: Toasts
  remembering: Derive<boolean>
  memory: Derive<ProjectMemoryPanel | undefined>
  threadView: Derive<ThreadView | undefined>
  tick(): void
  openProject(projectId: string, tab?: ProjectView): void
  openTeam(agentId: string): void
  openTeamSheet(projectId: string, agent?: ProjectAgentSummary): void
  openJobSheet(agentId: string, job?: ProjectJob): void
}

const toggleAgentPause = (parts: Parts, agent: ProjectAgentSummary) => {
  const verb = agent.paused ? 'resume' : 'pause'
  return parts.toasts.attempt(`Couldn’t ${verb} ${agent.name}`, () =>
    parts.store.updateAgent({ id: agent.id, paused: !agent.paused }),
  )
}

export { toggleAgentPause, type Parts }
