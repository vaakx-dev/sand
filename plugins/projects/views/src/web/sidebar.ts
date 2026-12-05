import type { ShellGroup, ShellRow } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'
import type { ProjectGroup } from '@sand/web-client/contract'
import { span } from '@vaakx-dev/vrui'
import { projectRoute } from '../contract'
import type { Parts } from './parts'
import { rollupProject } from './status'

const orderedProjects = (groups: ProjectGroup[]) =>
  groups.filter(group => !group.archived).toSorted((first, second) => Number(second.pinned) - Number(first.pinned))

const memoryTrail = (parts: Parts, projectId: string) => {
  const toCheck = parts.memory.get()?.toCheck(projectId) ?? 0
  if (!toCheck) return undefined
  return () =>
    span({ title: `${plural(toCheck, 'memory item')} to check` }, parts.ctx.kit.badge('warning', String(toCheck)))
}

const rowOf = (parts: Parts, group: ProjectGroup): ShellRow => {
  const { kit, projects } = parts.ctx
  const agents = parts.store.agents(group.id)
  const rollup = rollupProject(agents)
  const trail = memoryTrail(parts, group.id)
  return {
    id: group.id,
    label: group.name,
    to: { kind: projectRoute, id: group.id },
    lead: () => kit.projectIcon(group.name, projects.groupIcon(group), 20),
    ...(rollup.status && { status: rollup.status }),
    ...(rollup.detail && { detail: () => rollup.detail }),
    ...(trail && { trail }),
  }
}

const projectsGroups = (parts: Parts): ShellGroup[] => {
  const { projects } = parts.ctx
  const rows = orderedProjects(projects.groups()).map(group => rowOf(parts, group))
  return [
    {
      id: 'projects',
      label: 'Projects',
      rows,
      ...(projects.known() && !rows.length && { empty: 'No projects yet.' }),
    },
  ]
}

export { projectsGroups }
