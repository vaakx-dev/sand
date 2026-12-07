import type { AgentSummary, TopLevelAgentRole } from '@sand/agents/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { derive, div, dynamicChild, show, sig, span } from '@vaakx-dev/vrui'
import { deleteAction, switchRole } from '../actions'
import type { Parts } from '../parts'
import { agentName } from '../work'
import { advancedBlock } from './advanced'
import { foldersBlock } from './folders'

type AgentRef = () => AgentSummary | undefined

const ROLE_CHOICES: { value: TopLevelAgentRole; label: string }[] = [
  { value: 'thread', label: 'Thread' },
  { value: 'bot', label: 'Bot' },
  { value: 'project', label: 'Project' },
]

function nameOf(agent: AgentRef) {
  return agentName(agent() ?? {})
}

function isTopLevel(role: AgentSummary['role'] | undefined): role is TopLevelAgentRole {
  return role === 'thread' || role === 'bot' || role === 'project'
}

function isManagedAgent(parts: Parts, subject: Subject) {
  if (subject.draft) return false
  const agent = parts.store.find(subject.session)
  return agent !== undefined && agent.role !== 'thread' && agent.role !== 'sub'
}

function nameBlock(parts: Parts, id: string, agent: AgentRef) {
  const { kit } = parts.ctx
  const editing = sig(false)
  const draft = sig('')
  const save = () => {
    const name = draft.get().trim()
    editing.set(false)
    if (name && name !== agent()?.name) void parts.toasts.attempt('Couldn’t rename', () => parts.store.update(id, { name }))
  }
  const start = () => {
    draft.set(agent()?.name ?? '')
    editing.set(true)
  }
  return div(
    { class: 'flex min-w-0 flex-col gap-2' },
    div({ class: 'ui-section-head text-neutral-400' }, 'Name'),
    dynamicChild(editing, open =>
      open
        ? kit.textInput({
            bindValue: draft,
            maxLength: 60,
            'aria-label': 'Name',
            onMount: node => node.select(),
            onBlur: save,
            onKeyDown: event => {
              if (event.key === 'Enter') save()
              if (event.key === 'Escape') editing.set(false)
            },
          })
        : kit.plainButton({ title: 'Rename', class: 'ui-row -mx-2 min-w-0 px-2 py-1.5 text-left text-sm font-medium text-neutral-100 hover:bg-neutral-800', onClick: start }, () => nameOf(agent)),
    ),
  )
}

function roleBlock(parts: Parts, agent: AgentRef) {
  const { kit } = parts.ctx
  const pick = (role: TopLevelAgentRole) => {
    const current = agent()
    if (!current || current.role === role) return
    void switchRole(parts, current, role)
  }
  return show(
    () => isTopLevel(agent()?.role),
    () =>
      div(
        { class: 'flex min-w-0 flex-col gap-2' },
        div({ class: 'ui-section-head text-neutral-400' }, 'Role'),
        kit.segmented<TopLevelAgentRole>(
          ROLE_CHOICES,
          () => {
            const role = agent()?.role
            return isTopLevel(role) ? role : 'bot'
          },
          pick,
          { label: 'Role', fill: true },
        ),
      ),
  )
}

function groupBlock(parts: Parts, id: string, agent: AgentRef) {
  const { kit } = parts.ctx
  const draft = sig(agent()?.group ?? '')
  const commit = () => {
    const next = draft.get().trim() || null
    const current = agent()?.group?.trim() || null
    if (next !== current) void parts.toasts.attempt('Couldn’t update folder', () => parts.store.update(id, { group: next }))
  }
  return show(
    () => agent()?.role === 'bot' || agent()?.role === 'project',
    () =>
      div(
        { class: 'flex min-w-0 flex-col gap-2' },
        div({ class: 'ui-section-head text-neutral-400' }, 'Sidebar folder'),
        kit.textInput({
          bindValue: draft,
          maxLength: 60,
          placeholder: 'Optional folder name',
          'aria-label': 'Sidebar folder',
          onBlur: commit,
          onKeyDown: event => {
            if (event.key === 'Enter') commit()
          },
        }),
      ),
  )
}

function actionsBlock(parts: Parts, id: string, agent: AgentRef) {
  const { kit } = parts.ctx
  const paused = () => agent()?.paused ?? false
  const pause = () =>
    void parts.toasts.attempt(`Couldn’t ${paused() ? 'resume' : 'pause'} ${nameOf(agent)}`, () =>
      parts.store.update(id, { paused: !paused() }),
    )
  const remove = deleteAction(parts, id, nameOf(agent))
  return div(
    { class: 'flex w-full items-center gap-2 pt-1' },
    kit.secondaryAction({ onClick: pause }, () => (paused() ? 'Resume' : 'Pause')),
    span({ class: 'flex-1' }),
    kit.confirmButton({ action: { ...remove, label: 'Delete' } }),
  )
}

function detailsForAgent(parts: Parts, id: string) {
  const agent = () => parts.store.find(id)
  return div(
    { class: 'flex min-w-0 flex-col gap-5 px-2 py-2' },
    nameBlock(parts, id, agent),
    roleBlock(parts, agent),
    groupBlock(parts, id, agent),
    foldersBlock(parts, id, () => agent()?.folders ?? []),
    advancedBlock(parts, id, agent),
    actionsBlock(parts, id, agent),
  )
}

function agentDetails(parts: Parts, subject: () => Subject) {
  return dynamicChild(
    derive(() => subject().session),
    id => detailsForAgent(parts, id),
  )
}

export { agentDetails, isManagedAgent }
