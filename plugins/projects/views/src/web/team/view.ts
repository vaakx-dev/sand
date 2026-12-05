import type { ProjectAgentSummary } from '@sand/projects/contract'
import type { ContextMenu } from '@sand/ui-kit/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'
import { derive, div, dynamicChild, list, show } from '@vaakx-dev/vrui'
import { card, cardNote, moreButton } from '../card'
import { toggleAgentPause, type Parts } from '../parts'
import { agentStatusLabel, agentWorkState, formatBudget } from '../status'

const agentMenu = (parts: Parts, agent: ProjectAgentSummary): MenuAction[] => {
  const actions: MenuAction[] = [
    { id: 'edit', label: 'Edit', icon: 'pencil', run: () => parts.openTeamSheet(agent.projectId, agent) },
    {
      id: 'pause',
      label: agent.paused ? 'Resume' : 'Pause',
      run: () => void toggleAgentPause(parts, agent),
    },
  ]
  if (agent.role === 'team') {
    actions.push({
      id: 'remove',
      label: 'Remove',
      icon: 'trash',
      danger: true,
      confirm: `Remove ${agent.name}? Its conversation history stays in the project.`,
      run: () => void parts.toasts.attempt(`Couldn’t remove ${agent.name}`, () => parts.store.removeAgent(agent.id)),
    })
  }
  return actions
}

const agentMeta = (agent: ProjectAgentSummary) => {
  const items: string[] = [agentStatusLabel(agent.status)]
  if (agent.workers > 0) items.push(plural(agent.workers, 'active worker'))
  const budget = formatBudget(agent.spent, agent.budget)
  if (budget) items.push(budget)
  return items.join(' · ')
}

const agentCard = (parts: Parts, menu: ContextMenu, agent: ProjectAgentSummary, onOpen: () => void) => {
  const { kit } = parts.ctx
  const spec = () => ({ title: agent.name, actions: agentMenu(parts, agent) })
  const attention = agent.status === 'waiting' || agent.status === 'limited'
  const more = moreButton(kit, menu, spec)
  return card(
    { 'data-agent': agent.id },
    kit.listRow({
      surface: 'group',
      title: agent.name,
      meta: agentMeta(agent),
      lead: kit.stateIcon(agentWorkState(agent.status), 'sm', attention),
      opens: true,
      actions: more,
      onClick: onOpen,
    }),
    agent.domain ? cardNote(agent.domain) : null,
  )
}

const leadCard = (parts: Parts, menu: ContextMenu, lead: ProjectAgentSummary) =>
  div(
    { class: 'flex min-w-0 flex-col gap-2' },
    agentCard(parts, menu, lead, () => parts.openProject(lead.projectId, 'chat')),
  )

const teamView = (parts: Parts, projectId: string) => {
  const { kit } = parts.ctx
  const menu = kit.contextMenu()
  const lead = derive(() => parts.store.lead(projectId))
  const teams = derive(() => parts.store.teams(projectId))

  return kit.pageBody(
    {},
    div(
      { class: 'flex min-w-0 flex-col gap-8' },
      dynamicChild(lead, found =>
        found ? kit.pageSection({ title: 'Project lead' }, leadCard(parts, menu, found)) : null,
      ),
      kit.pageSection(
        {
          title: 'Team leads',
          action: kit.secondaryAction({ size: 'sm', onClick: () => parts.openTeamSheet(projectId) }, kit.icon('plus', 'sm'), 'Add team lead'),
        },
        list(
          teams,
          agent => agent.id,
          agent => dynamicChild(agent, value => agentCard(parts, menu, value, () => parts.openTeam(value.id))),
          div({ class: 'flex flex-col gap-3' }),
        ),
        show(
          () => !teams.get().length,
          () =>
            kit.emptyState({
              text: 'No team leads yet. Add one to give a domain its own lead and workers.',
            }),
        ),
      ),
    ),
    menu.view(),
  )
}

export { teamView }
