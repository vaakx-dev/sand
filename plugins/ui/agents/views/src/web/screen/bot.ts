import type { AgentSummary } from '@sand/agents/contract'
import type { ChatAction } from '@sand/transcript/contract'
import type { Route, Screen } from '@sand/ui-shell/contract'
import { div, dynamicChild, show, span, untrack } from '@vaakx-dev/vrui'
import { chatView } from '../chat/view'
import type { PendingCreate } from '../pending'
import { saveAgent, type Parts } from '../parts'
import { agentName, faceStateOf } from '../work'

const FILL = 'flex min-h-0 min-w-0 flex-1 flex-col'

function missing({ ctx: { kit } }: Parts) {
  return kit.pageBody({}, kit.emptyState({ text: 'This agent is gone.' }))
}

function pendingStatus(parts: Parts, entry: PendingCreate) {
  const { kit } = parts.ctx
  if (!entry.error) {
    return div(
      { class: 'mt-3 flex items-center gap-2 text-xs text-neutral-400' },
      kit.spinner(14),
      span('Setting up…'),
    )
  }
  return div(
    { class: 'mt-3 flex flex-col gap-2 rounded-lg border border-danger-500/30 bg-danger-500/10 px-3 py-2 text-sm' },
    kit.errorText(`Couldn’t create: ${entry.error}`),
    div(
      { class: 'flex items-center gap-2' },
      kit.secondaryAction({ onClick: () => parts.store.retryCreate(entry.tempId) }, 'Retry'),
      kit.quietButton({ onClick: () => parts.store.dismissCreate(entry.tempId) }, 'Dismiss'),
    ),
  )
}

function pendingScreen(parts: Parts, id: string) {
  const { kit } = parts.ctx
  const pending = () => parts.store.pendingCreate(id)
  return div(
    { class: 'min-h-0 flex-1 overflow-auto overscroll-contain' },
    div(
      { class: [kit.pageColumn, 'flex flex-col px-3 pt-4 md:px-4'] },
      dynamicChild(pending, entry => {
        if (!entry) return null
        return div(
          { class: 'flex flex-col gap-2' },
          entry.prompt
            ? div(
                { class: 'chat-row mt-2 mb-2 flex flex-col items-end gap-2 pl-16 md:pl-32' },
                div(
                  {
                    'data-part': 'user-message',
                    class: 'max-w-full rounded-xl bg-neutral-800 px-3 py-2 text-sm whitespace-pre-wrap text-neutral-100',
                  },
                  entry.prompt,
                ),
              )
            : null,
          pendingStatus(parts, entry),
        )
      }),
    ),
  )
}

function headerOf(parts: Parts, id: string) {
  const { kit } = parts.ctx
  const agent = () => parts.store.find(id)
  const isPending = () => Boolean(parts.store.pendingCreate(id))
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
      () => Boolean(agent()) && !isPending(),
      () => kit.iconButton({ title: 'Profile', 'aria-label': 'Profile', onClick: () => parts.profile(id) }, kit.icon('sliders')),
    ),
  )
}

function agentScreen(parts: Parts, route: () => Route): Screen {
  const id = untrack(route).id ?? ''
  const creating = () => Boolean(parts.store.pendingCreate(id))
  const known = () => Boolean(parts.store.find(id)) && !creating()
  const gone = () => parts.store.agents.get() !== undefined && !known() && !creating()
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
        show(creating, () => pendingScreen(parts, id)),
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
