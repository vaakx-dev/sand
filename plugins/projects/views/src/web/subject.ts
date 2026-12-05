import type { ProjectAgentSummary } from '@sand/projects/contract'
import type { Subject } from '@sand/ui-shell/contract'
import type { Parts } from './parts'

const projectSubject = (parts: Parts) => (agent: ProjectAgentSummary): Subject => {
  const { projects, threads } = parts.ctx
  const chat = threads.get(agent.id)
  const group = projects.get(agent.projectId)
  const location = group?.locations.find(entry => !entry.missing) ?? group?.locations[0]
  return {
    session: agent.id,
    owner: 'project',
    device: chat?.device ?? location?.device ?? threads.device(),
    cwd: chat?.info.cwd ?? location?.path,
  }
}

export { projectSubject }
