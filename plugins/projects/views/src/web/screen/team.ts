import type { ProjectAgentSummary } from '@sand/projects/contract'
import type { ChatAction } from '@sand/transcript/contract'
import type { Route, Screen } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'
import { div, dynamicChild, show, span, untrack } from '@vaakx-dev/vrui'
import { projectRoute, teamRoute } from '../../contract'
import { automationView } from '../automation/view'
import { agentChatView } from '../chat'
import { toggleAgentPause, type Parts } from '../parts'
import { agentStatusLabel, agentWorkState, formatBudget } from '../status'

type TeamTab = 'chat' | 'automation'

const FILL = 'flex min-h-0 min-w-0 flex-1 flex-col'

const TAB_CHOICES: { value: TeamTab; label: string }[] = [
  { value: 'chat', label: 'Chat' },
  { value: 'automation', label: 'Automation' },
]

const teamTab = (tab: string | undefined): TeamTab => (tab === 'automation' ? 'automation' : 'chat')

const summaryBar = (parts: Parts, agent: ProjectAgentSummary) => {
  const { kit } = parts.ctx
  const leadName = parts.store.lead(agent.projectId)?.name ?? 'Project lead'
  const budget = formatBudget(agent.spent, agent.budget)
  const attention = agent.status === 'waiting' || agent.status === 'limited'

  return div(
    { class: 'flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-800 px-4 py-2 text-xs text-neutral-400' },
    span(
      { class: 'inline-flex items-center gap-1.5' },
      kit.stateIcon(agentWorkState(agent.status), 'sm', attention),
      agentStatusLabel(agent.status),
    ),
    span({ class: 'inline-flex items-center gap-1' }, 'Reports to ', span({ class: 'text-neutral-200' }, leadName)),
    agent.domain ? span({ class: 'min-w-0 truncate text-neutral-200' }, agent.domain) : null,
    agent.workers > 0 ? kit.badge('accent', plural(agent.workers, 'active worker')) : null,
    budget ? span({ class: 'tabular-nums text-neutral-400' }, budget) : null,
  )
}

const headerOf = (parts: Parts, agentId: string, tab: () => TeamTab) => {
  const { kit, projects, shownChats, shell } = parts.ctx
  const agent = () => parts.store.find(agentId)
  const parentName = () => {
    parts.tick()
    const current = agent()
    return current ? projects.get(current.projectId)?.name : undefined
  }
  const goBack = () => {
    const current = agent()
    if (current) parts.openProject(current.projectId, 'team')
  }
  const actions = () => (tab() === 'chat' ? shownChats.actions() : [])
  const actionButton = ({ label, icon, run }: ChatAction) =>
    kit.iconButton({ title: label, 'aria-label': label, onClick: () => run(agentId) }, kit.icon(icon))
  const choose = (next: TeamTab) => shell.open({ kind: teamRoute, id: agentId, tab: next }, { replace: true })

  return div(
    { class: 'flex min-w-0 flex-1 items-center gap-2' },
    kit.backButton({ title: 'Back to team', onClick: goBack }),
    div(
      { class: 'flex min-w-0 flex-col' },
      kit.barTitle(() => agent()?.name ?? 'Team lead'),
      show(
        () => Boolean(parentName()),
        () => kit.metaLine(() => parentName() ?? ''),
      ),
    ),
    span({ class: 'flex-1' }),
    dynamicChild(agent, found =>
      found
        ? div(
            { class: 'flex shrink-0 items-center gap-1' },
            kit.quietButton({ size: 'sm', onClick: () => void toggleAgentPause(parts, found) }, found.paused ? 'Resume' : 'Pause'),
            kit.iconButton(
              { size: 'sm', title: 'Edit team lead', 'aria-label': 'Edit team lead', onClick: () => parts.openTeamSheet(found.projectId, found) },
              kit.icon('pencil', 'sm'),
            ),
          )
        : null,
    ),
    dynamicChild(actions, shown => div({ class: 'flex' }, shown.map(actionButton))),
    kit.segmented(TAB_CHOICES, tab, choose, { label: 'View', class: 'shrink-0' }),
  )
}

const teamScreen = (parts: Parts, route: () => Route): Screen => {
  const agentId = untrack(route).id ?? ''
  const agent = () => parts.store.find(agentId)
  const tab = () => teamTab(route().tab)

  const content = () =>
    div(
      { class: FILL },
      dynamicChild(agent, found => (found ? summaryBar(parts, found) : null)),
      dynamicChild(
        () => (tab() === 'automation' ? agentId : undefined),
        id => (id ? automationView(parts, id) : null),
      ),
      div(
        { class: FILL, hidden: () => tab() !== 'chat' },
        agentChatView({
          parts,
          id: agentId,
          agent,
          shown: () => tab() === 'chat',
          empty: () => 'No messages yet. Give this team lead direction for its domain.',
        }),
      ),
    )

  return {
    head: () => headerOf(parts, agentId, tab),
    back: () => {
      const current = agent()
      return current ? { kind: projectRoute, id: current.projectId, tab: 'team' } : undefined
    },
    main: () =>
      div(
        { class: FILL },
        show(
          () => !parts.store.ready() && !agent(),
          () => parts.ctx.kit.pageBody({}, parts.ctx.kit.loadingState()),
        ),
        show(
          () => parts.store.ready() && !agent(),
          () => parts.ctx.kit.pageBody({}, parts.ctx.kit.emptyState({ text: 'This team lead is gone.' })),
        ),
        show(() => Boolean(agent()), content),
      ),
  }
}

const teamScreens = (parts: Parts) => ({
  render(route: () => Route) {
    return teamScreen(parts, route)
  },
})

export { teamScreens }
