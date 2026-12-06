import type { AgentSummary, TopLevelAgentRole } from '@sand/agents/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { div, dynamicChild, list, show, sig, span } from '@vaakx-dev/vrui'
import { deleteAction, switchRole } from '../actions'
import { saveAgent, type Parts } from '../parts'
import { agentName } from '../work'
import { advancedBlock } from './advanced'
import { foldersBlock } from './folders'
import { internalsBlock } from './internals'
import { modelField, UNSET_SETTINGS } from './model'
import { schedulesBlock } from './schedules'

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

function nameField(parts: Parts, id: string, agent: AgentRef) {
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
  return dynamicChild(editing, open =>
    open
      ? kit.textInput({
          bindValue: draft,
          maxLength: 60,
          'aria-label': 'Name',
          class: 'max-w-48',
          onMount: node => node.select(),
          onBlur: save,
          onKeyDown: event => {
            if (event.key === 'Enter') save()
            if (event.key === 'Escape') editing.set(false)
          },
        })
      : kit.plainButton({ title: 'Rename', class: 'min-w-0 rounded-sm', onClick: start }, kit.sheetTitle(() => nameOf(agent))),
  )
}

function roleBlock(parts: Parts, agent: AgentRef, close: () => void) {
  const { kit } = parts.ctx
  const pick = (role: TopLevelAgentRole) => {
    const current = agent()
    if (!current || current.role === role) return
    void switchRole(parts, current, role).then(() => {
      if (role === 'thread') close()
    })
  }
  return show(
    () => isTopLevel(agent()?.role),
    () =>
      kit.pageSection(
        { title: 'Role' },
        kit.segmented<TopLevelAgentRole>(
          ROLE_CHOICES,
          () => {
            const role = agent()?.role
            return isTopLevel(role) ? role : 'bot'
          },
          pick,
          { label: 'Role' },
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
      kit.field(
        { label: 'Sidebar folder' },
        kit.textInput({
          bindValue: draft,
          maxLength: 60,
          placeholder: 'Optional folder name',
          onBlur: commit,
          onKeyDown: event => {
            if (event.key === 'Enter') commit()
          },
        }),
      ),
  )
}

function foot(parts: Parts, id: string, agent: AgentRef, close: () => void) {
  const { kit } = parts.ctx
  const paused = () => agent()?.paused ?? false
  const pause = () =>
    void parts.toasts.attempt(`Couldn’t ${paused() ? 'resume' : 'pause'} ${nameOf(agent)}`, () =>
      parts.store.update(id, { paused: !paused() }),
    )
  const remove = deleteAction(parts, id, nameOf(agent))
  return div(
    { class: 'flex w-full items-center gap-2' },
    kit.secondaryAction({ size: 'sm', onClick: pause }, () => (paused() ? `Resume ${nameOf(agent)}` : `Pause ${nameOf(agent)}`)),
    span({ class: 'flex-1' }),
    kit.confirmButton({
      action: {
        ...remove,
        label: 'Delete',
        run: async () => {
          await remove.run()
          close()
        },
      },
    }),
  )
}

function profileSheet(parts: Parts, id: string): SheetSpec {
  const agent = () => parts.store.find(id)
  return {
    label: `${nameOf(agent)} profile`,
    head: () => div({ class: 'flex min-w-0 flex-1 items-center gap-3' }, nameField(parts, id, agent)),
    body: close =>
      div(
        { class: 'flex flex-col gap-6 pt-2' },
        roleBlock(parts, agent, close),
        groupBlock(parts, id, agent),
        modelField(parts, () => agent() ?? UNSET_SETTINGS, saveAgent(parts, id)),
        foldersBlock(parts, id, () => agent()?.folders ?? []),
        internalsBlock(parts, id, () => agent()?.role, close),
        schedulesBlock(parts, id),
        advancedBlock(parts, id, agent),
        list(parts.sections.items, section => section.id, section => section.get().render(id), div({ class: 'flex flex-col gap-6' })),
      ),
    foot: close => foot(parts, id, agent, close),
  }
}

export { profileSheet }
