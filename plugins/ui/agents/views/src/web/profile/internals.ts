import type { AgentSummary } from '@sand/agents/contract'
import { derive, div, dynamicChild, list, show, untrack } from '@vaakx-dev/vrui'
import type { Parts } from '../parts'
import { agentName, faceStateOf, statusLine } from '../work'

function internalRow(parts: Parts, child: () => AgentSummary, close: () => void) {
  const { kit } = parts.ctx
  const menu = kit.contextMenu()
  const actions = () => {
    const current = child()
    return [
      {
        id: 'open',
        label: 'Open chat',
        icon: 'message',
        run: () => {
          close()
          parts.open(current.id)
        },
      },
      {
        id: 'pause',
        label: current.paused ? 'Resume' : 'Pause',
        run: () =>
          parts.toasts.attempt(`Couldn’t ${current.paused ? 'resume' : 'pause'} ${agentName(current)}`, () =>
            parts.store.update(current.id, { paused: !current.paused }),
          ),
      },
      {
        id: 'delete',
        label: 'Delete',
        icon: 'trash',
        danger: true,
        confirm: `Delete ${agentName(current)}?`,
        run: () => parts.toasts.attempt(`Couldn’t delete ${agentName(current)}`, () => parts.store.remove(current.id)),
      },
    ]
  }
  const spec = () => ({ title: agentName(child()), actions: actions() })
  const faceKey = derive(() => {
    const current = child()
    return `${current.id}\0${current.color}\0${faceStateOf(current) ?? ''}`
  })
  return div(
    { class: 'contents' },
    kit.listRow({
      surface: 'raised',
      ...menu.target(spec, () => {
        close()
        parts.open(child().id)
      }),
      lead: dynamicChild(faceKey, () => {
        const current = untrack(child)
        const state = faceStateOf(current)
        return kit.botFace(current.id, current.color, 26, state ? { state } : {})
      }),
      title: () => agentName(child()),
      meta: () => {
        const current = child()
        return current.paused ? 'Paused' : (statusLine(current) ?? 'Internal agent')
      },
    }),
    menu.view(),
  )
}

function internalsBlock(parts: Parts, id: string, role: () => AgentSummary['role'] | undefined, close: () => void) {
  const { kit } = parts.ctx
  const internals = derive(() => parts.store.children(id, 'internal'))
  const add = () => parts.create({ role: 'internal', parent: id })

  return show(
    () => role() === 'bot' || role() === 'project',
    () =>
      kit.pageSection(
        {
          title: 'Internal agents',
          action: kit.secondaryAction({ size: 'sm', onClick: add }, 'Add internal'),
        },
        show(
          () => internals.get().length > 0,
          () =>
            list(
              internals,
              child => child.id,
              child => internalRow(parts, () => child.get(), close),
              div({ class: '-mx-2 flex flex-col' }),
            ),
        ),
        show(
          () => internals.get().length === 0,
          () => kit.secondaryText('No internal agents yet.'),
        ),
      ),
  )
}

export { internalsBlock }
