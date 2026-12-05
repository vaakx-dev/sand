import type { OwnerKind } from '@sand/orchestrator/contract'
import type { ProjectAgents } from '@sand/projects/contract'

const projectOwner = (agents: ProjectAgents): OwnerKind => ({
  label: id => agents.get(id)?.name || undefined,
  project: id => agents.get(id)?.projectId,
})

export { projectOwner }
