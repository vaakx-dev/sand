import type { AgentSummary } from '@sand/agents/contract'
import type { ChatAction } from '@sand/transcript/contract'
import type { Route, Screen } from '@sand/ui-shell/contract'
import { div, dynamicChild, show, span, untrack } from '@vaakx-dev/vrui'
import { chatView } from '../chat/view'
import { saveAgent, type Parts } from '../parts'
import { agentName, faceStateOf } from '../work'

const FILL = 'flex min-h-0 min-w-0 flex-1 flex-col'

function missing({ ctx: { kit } }: Parts) {
  return kit.pageBody({}, kit.emptyState({ text: 'This agent is gone.' }))
}

function headerOf(parts: Parts, id: string) {
  const { kit } = parts.ctx
  const agent = () => parts.store.find(id)
  const title = () => agentName(agent() ?? {})
  const face = (found: AgentSummary | undefined) => {
    if (!found) return null
    const state = faceStateOf(found)
    return span(
      { class: 'shrink-0' },
      kit.botFace(id, found.color, 26, state ? { state, label: agentName(found) } : { label: agentName(found) }),
    )
  }
  const actions = () => parts.ctx.shownChats.actions()
  const actionButton = ({ label, icon, run }: ChatAction) =>
    kit.iconButton({ title: label, 'aria-label': label, onClick: () => run(id) }, kit.icon(icon))

  return div(
    { class: 'flex min-w-0 flex-1 items-center gap-3' },
    dynamicChild(agent, face),
    kit.barTitle(title),
    span({ class: 'flex-1' }),
    dynamicChild(actions, shown => div({ class: 'flex' }, shown.map(actionButton))),
    show(
      () => Boolean(agent()),
      () => kit.iconButton({ title: 'Profile', 'aria-label': 'Profile', onClick: () => parts.profile(id) }, kit.icon('sliders')),
    ),
  )
}

function agentScreen(parts: Parts, route: () => Route): Screen {
  const id = untrack(route).id ?? ''
  const known = () => Boolean(parts.store.find(id))
  const gone = () => parts.store.agents.get() !== undefined && !known()
  const save = saveAgent(parts, id)

  const screen = () =>
    chatView({
      parts,
      id,
      agent: () => parts.store.find(id),
      shown: () => true,
      profile: () => parts.profile(id),
      resume: () => save({ paused: false }),
    })

  return {
    head: () => headerOf(parts, id),
    main: () =>
      div(
        { class: FILL },
        show(gone, () => missing(parts)),
        show(known, screen),
      ),
  }
}

function botScreens(parts: Parts) {
  return {
    render(route: () => Route) {
      return agentScreen(parts, route)
    },
    prefetch() {},
  }
}

export { botScreens }
