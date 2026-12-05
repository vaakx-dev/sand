import type { ChatAction } from '@sand/transcript/contract'
import type { Route, Screen } from '@sand/ui-shell/contract'
import { derive, div, dynamicChild, show, span, untrack } from '@vaakx-dev/vrui'
import { agentChatView } from '../chat'
import type { Parts } from '../parts'

const FILL = 'flex min-h-0 min-w-0 flex-1 flex-col'

const headerOf = (parts: Parts, projectId: string) => {
  const { kit, projects, shownChats } = parts.ctx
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
  const actions = () => (leadId() ? shownChats.actions() : [])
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

  return div(
    { class: 'flex min-w-0 flex-1 items-center gap-3' },
    dynamicChild(icon, found => found),
    kit.barTitle(title),
    span({ class: 'flex-1' }),
    dynamicChild(actions, shown => div({ class: 'flex' }, shown.map(actionButton))),
  )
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
  const leadId = derive(() => parts.store.lead(projectId)?.id)

  const content = () =>
    div(
      { class: FILL },
      dynamicChild(leadId, id =>
        id
          ? agentChatView({
              parts,
              id,
              agent: () => parts.store.find(id),
              shown: () => true,
              empty: () => 'No messages yet.',
            })
          : parts.ctx.kit.pageBody({}, parts.ctx.kit.loadingState()),
      ),
    )

  return {
    head: () => headerOf(parts, projectId),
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

export { projectScreens }
