import type { ChatAction } from '@sand/transcript/contract'
import type { Route, Screen } from '@sand/ui-shell/contract'
import { derive, div, dynamicChild, show, span, untrack } from '@vaakx-dev/vrui'
import { projectRoute, type ProjectView } from '../../contract'
import { automationView } from '../automation/view'
import { agentChatView } from '../chat'
import type { Parts } from '../parts'
import { teamView } from '../team/view'
import { threadsView } from '../threads/view'

const FILL = 'flex min-h-0 min-w-0 flex-1 flex-col'

const LABELS: Record<ProjectView, string> = {
  chat: 'Chat',
  team: 'Team',
  memory: 'Memory',
  automation: 'Automation',
  threads: 'Threads',
}

const viewsOf = (parts: Parts): ProjectView[] => [
  'chat',
  'team',
  ...(parts.remembering.get() ? (['memory'] as const) : []),
  'automation',
  'threads',
]

const shownView = (parts: Parts, tab: string | undefined): ProjectView => {
  const views = viewsOf(parts)
  return views.find(view => view === tab) ?? 'chat'
}

const headerOf = (parts: Parts, projectId: string, view: () => ProjectView) => {
  const { kit, projects, shownChats, shell } = parts.ctx
  const group = () => {
    parts.tick()
    return projects.get(projectId)
  }
  const title = () => group()?.name ?? 'Project'
  const icon = () => {
    const found = group()
    return found ? kit.projectIcon(found.name, projects.groupIcon(found), 20) : null
  }
  const leadId = () => parts.store.lead(projectId)?.id
  const actions = () => (view() === 'chat' && leadId() ? shownChats.actions() : [])
  const actionButton = ({ label, icon: glyph, run }: ChatAction) =>
    kit.iconButton(
      {
        title: label,
        'aria-label': label,
        onClick: () => {
          const id = leadId()
          if (id) run(id)
        },
      },
      kit.icon(glyph),
    )
  const choose = (tab: ProjectView) => shell.open({ kind: projectRoute, id: projectId, tab }, { replace: true })
  const choices = () => viewsOf(parts).map(value => ({ value, label: LABELS[value] }))

  return div(
    { class: 'flex min-w-0 flex-1 items-center gap-3' },
    dynamicChild(icon, found => found),
    kit.barTitle(title),
    span({ class: 'flex-1' }),
    dynamicChild(actions, shown => div({ class: 'flex' }, shown.map(actionButton))),
    dynamicChild(choices, list => kit.segmented(list, view, choose, { label: 'View', class: 'shrink-0' })),
  )
}

const memoryTab = (parts: Parts, projectId: string) =>
  dynamicChild(parts.memory, panel =>
    panel ? panel.render(projectId) : parts.ctx.kit.pageBody({}, parts.ctx.kit.emptyState({ text: 'Memory is turned off.' })),
  )

const secondaryTab = (parts: Parts, projectId: string, view: Exclude<ProjectView, 'chat'>) => {
  switch (view) {
    case 'team':
      return teamView(parts, projectId)
    case 'memory':
      return memoryTab(parts, projectId)
    case 'automation':
      return dynamicChild(
        () => parts.store.lead(projectId)?.id,
        leadId => (leadId ? automationView(parts, leadId) : parts.ctx.kit.pageBody({}, parts.ctx.kit.loadingState())),
      )
    case 'threads':
      return threadsView(parts, projectId)
  }
}

const projectScreen = (parts: Parts, route: () => Route): Screen => {
  const projectId = untrack(route).id ?? ''
  if (projectId) untrack(() => void parts.store.openLead(projectId))

  const known = () => {
    parts.tick()
    return Boolean(parts.ctx.projects.get(projectId))
  }
  const gone = () => {
    parts.tick()
    return parts.ctx.projects.known() && !known()
  }
  const view = () => shownView(parts, route().tab)
  const leadId = derive(() => parts.store.lead(projectId)?.id)
  const pageView = () => {
    const current = view()
    return current === 'chat' ? undefined : current
  }

  const content = () =>
    div(
      { class: FILL },
      dynamicChild(pageView, current => (current ? secondaryTab(parts, projectId, current) : null)),
      div(
        { class: FILL, hidden: () => view() !== 'chat' },
        dynamicChild(leadId, id =>
          id
            ? agentChatView({
                parts,
                id,
                agent: () => parts.store.find(id),
                shown: () => view() === 'chat',
                empty: () => 'No messages yet. Tell the project lead what to work on.',
              })
            : parts.ctx.kit.pageBody({}, parts.ctx.kit.loadingState()),
        ),
      ),
    )

  return {
    head: () => headerOf(parts, projectId, view),
    main: () =>
      div(
        { class: FILL },
        show(gone, () => parts.ctx.kit.pageBody({}, parts.ctx.kit.emptyState({ text: 'This project is gone.' }))),
        show(known, content),
      ),
  }
}

const projectScreens = (parts: Parts) => ({
  render(route: () => Route) {
    return projectScreen(parts, route)
  },
  prefetch(route: Route) {
    if (route.id) void parts.store.openLead(route.id)
  },
})

export { projectScreens, shownView }
