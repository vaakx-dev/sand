import type { AgentSummary } from '@sand/agents/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { threadRouteKind } from '@sand/web-client/contract'
import type { Parts } from './parts'
import { agentName, agentRoute } from './work'

type SwitchableRole = 'bot' | 'thread'

const ROLE_LABELS: Record<SwitchableRole, string> = {
  bot: 'Bot',
  thread: 'Thread',
}

function leave({ ctx }: Parts, id: string) {
  const route = ctx.shell.current()
  if (route.kind === agentRoute && route.id === id) ctx.shell.land({ forget: { kind: agentRoute, id } })
}

function switchRole(parts: Parts, agent: AgentSummary, role: SwitchableRole) {
  return parts.toasts.attempt(`Couldn’t switch ${agentName(agent)} to ${ROLE_LABELS[role]}`, async () => {
    await parts.store.update(agent.id, { role })
    const route = parts.ctx.shell.current()
    if (role === 'thread' && route.kind === agentRoute && route.id === agent.id) {
      parts.ctx.shell.open({ kind: threadRouteKind, id: agent.id }, { replace: true })
    }
  })
}

function profileAction(parts: Parts, agent: AgentSummary): MenuAction {
  return { id: 'details', label: 'Details', icon: 'info', run: () => parts.profile(agent.id) }
}

function pauseAction(parts: Parts, agent: AgentSummary): MenuAction {
  return {
    id: 'pause',
    icon: agent.paused ? 'play' : 'pause',
    label: agent.paused ? 'Resume' : 'Pause',
    run: () =>
      parts.toasts.attempt(`Couldn’t ${agent.paused ? 'resume' : 'pause'} ${agentName(agent)}`, () =>
        parts.store.update(agent.id, { paused: !agent.paused }),
      ),
  }
}

function deleteAction(parts: Parts, id: string, name: string): MenuAction {
  return {
    id: 'delete',
    label: 'Delete',
    icon: 'trash',
    danger: true,
    confirm: `Delete ${name}, its chat and memory?`,
    run: async () => {
      await parts.store.remove(id)
      leave(parts, id)
    },
  }
}

export { deleteAction, pauseAction, profileAction, switchRole }
