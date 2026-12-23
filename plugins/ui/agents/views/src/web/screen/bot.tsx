import type { AgentSummary } from '@sand/agents/contract'
import type { ChatAction } from '@sand/transcript/contract'
import { agentMenu } from '../sidebar'
import { menuTarget, Watch, When } from '@sand/web-client/web/contract'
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
    return (
      <div className="mt-3 flex items-center gap-2 text-xs text-neutral-400">
        {kit.spinner(14)}
        <span>{'Setting up…'}</span>
      </div>
    )
  }
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-lg border border-danger-500/30 bg-danger-500/10 px-3 py-2 text-sm">
      {kit.errorText(`Couldn’t create: ${entry.error}`)}
      <div className="flex items-center gap-2">
        {kit.secondaryAction({ onClick: () => parts.store.retryCreate(entry.tempId) }, 'Retry')}
        {kit.quietButton({ onClick: () => parts.store.dismissCreate(entry.tempId) }, 'Dismiss')}
      </div>
    </div>
  )
}

function pendingScreen(parts: Parts, id: string) {
  const { kit } = parts.ctx
  const pending = () => parts.store.pendingCreate(id)
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
      <div className={[kit.pageColumn, 'flex flex-col px-3 pt-4 md:px-4'].filter(Boolean).join(' ')}>
        <Watch source={pending}>
          {entry => {
            if (!entry) return null
            return (
              <div className="flex flex-col gap-2">
                {entry.prompt ? (
                  <div className="chat-row mt-2 mb-2 flex flex-col items-end gap-2 pl-16 md:pl-32">
                    <div data-part="user-message" className="max-w-full rounded-lg bg-neutral-800 px-3 py-2 text-sm whitespace-pre-wrap text-neutral-100">
                      {entry.prompt}
                    </div>
                  </div>
                ) : null}
                {pendingStatus(parts, entry)}
              </div>
            )
          }}
        </Watch>
      </div>
    </div>
  )
}

function headerOf(parts: Parts, id: string) {
  const { kit } = parts.ctx
  const agent = () => parts.store.find(id)
  const title = () => agentName(agent() ?? {})
  const menu = kit.contextMenu()
  const spec = () => {
    const current = agent()
    return current && { title: title(), actions: agentMenu(parts, current) }
  }
  const target = menuTarget(menu.target(spec, event => menu.openBelow(event, spec)))
  const face = (found: AgentSummary | undefined) => {
    if (!found) return null
    const state = faceStateOf(found)
    return <span className="shrink-0">{kit.botFace(id, found.color, 26, state ? { state, label: agentName(found) } : { label: agentName(found) })}</span>
  }
  const actions = () => parts.ctx.shownChats.actions()
  const actionButton = ({ label, icon, run }: ChatAction) => kit.iconButton({ title: label, 'aria-label': label, onClick: () => run(id) }, kit.icon(icon))

  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <Watch source={agent}>{face}</Watch>
      <button ref={target} type="button" aria-haspopup="menu" className="ui-control flex min-w-0 items-center gap-1 px-1 hover:bg-neutral-800 touch:min-h-10">
        {kit.barTitle(title)}
        {kit.icon('down', 'xs')}
      </button>
      {menu.view()}
      <Watch source={actions}>{shown => (shown.length ? <div className="flex shrink-0">{shown.map(actionButton)}</div> : null)}</Watch>
    </div>
  )
}

function agentBody(parts: Parts, id: string) {
  const creating = () => Boolean(parts.store.pendingCreate(id))
  const gone = () => parts.store.selected.missing(id) && !parts.store.find(id) && !creating()
  const known = () => !creating() && !gone()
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

  return (
    <div className={FILL}>
      <When source={gone}>{() => missing(parts)}</When>
      <When source={creating}>{() => pendingScreen(parts, id)}</When>
      <When source={known}>{screen}</When>
    </div>
  )
}

export { headerOf, agentBody }
