import type { AgentSummary, AgentUpdatePatch, Computer, TopLevelAgentRole } from '@sand/agents/contract'
import type { SavedFolder } from '@sand/folders/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { derive, div, dynamicChild, show, sig, type Child } from '@vaakx-dev/vrui'
import { deleteAction, switchRole } from '../actions'
import type { Parts } from '../parts'
import { agentName } from '../work'
import { advancedBlock } from './advanced'
import { folderChecklist } from './folders'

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

function arraysEqual(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((item, index) => item === right[index])
}

function editorForAgent(parts: Parts, id: string, done: () => void) {
  const { kit } = parts.ctx
  const agent = () => parts.store.find(id)
  const initial = agent()

  const name = sig(initial?.name ?? '')
  const role = sig<TopLevelAgentRole>(isTopLevel(initial?.role) ? initial.role : 'bot')
  const group = sig(initial?.group ?? '')
  const folders = sig<string[]>([...(initial?.folders ?? [])])
  const computer = sig<Computer>(initial?.computer ?? 'none')
  const budget = sig<number | null>(initial?.budget ?? null)
  const saving = sig(false)

  const toggleFolder = (folderId: string) => {
    folders.update(current => (current.includes(folderId) ? current.filter(item => item !== folderId) : [...current, folderId]))
  }

  const onAddedFolder = (folder: SavedFolder) => {
    folders.update(current => (current.includes(folder.id) ? current : [...current, folder.id]))
  }

  const save = async () => {
    const current = agent()
    if (!current || saving.get()) return
    saving.set(true)
    try {
      const patch: AgentUpdatePatch = {}
      const trimmedName = name.get().trim()
      if (trimmedName && trimmedName !== current.name) patch.name = trimmedName
      const nextGroup = group.get().trim() || null
      const currentGroup = current.group?.trim() || null
      if (nextGroup !== currentGroup) patch.group = nextGroup
      if (!arraysEqual(folders.get(), current.folders)) patch.folders = folders.get()
      if (computer.get() !== 'none' && computer.get() !== current.computer) patch.computer = computer.get()
      if (budget.get() !== (current.budget ?? null)) patch.budget = budget.get()

      let latest = current
      if (Object.keys(patch).length > 0) {
        const updated = await parts.toasts.attempt('Couldn’t save changes', () => parts.store.update(id, patch))
        if (!updated) return
        latest = updated
      }
      const nextRole = role.get()
      if (isTopLevel(latest.role) && nextRole !== latest.role) {
        await switchRole(parts, latest, nextRole)
      }
      done()
    } finally {
      saving.set(false)
    }
  }

  const paused = () => agent()?.paused ?? false
  const pause = () =>
    void parts.toasts.attempt(`Couldn’t ${paused() ? 'resume' : 'pause'} ${nameOf(agent)}`, () =>
      parts.store.update(id, { paused: !paused() }),
    )
  const remove = deleteAction(parts, id, nameOf(agent))

  const field = (label: string, control: Child) =>
    div({ class: 'flex min-w-0 flex-col gap-1.5' }, div({ class: 'ui-section-head' }, label), control)

  return div(
    { class: 'flex min-w-0 flex-col gap-3 p-2' },
    field(
      'Name',
      kit.textInput({
        bindValue: name,
        maxLength: 60,
        placeholder: 'Name',
        'aria-label': 'Name',
        onKeyDown: event => {
          if (event.key === 'Enter') void save()
        },
      }),
    ),
    show(
      () => isTopLevel(agent()?.role),
      () =>
        field(
          'Role',
          kit.segmented<TopLevelAgentRole>(ROLE_CHOICES, () => role.get(), next => role.set(next), { label: 'Role', fill: true }),
        ),
    ),
    show(
      () => role.get() === 'bot' || role.get() === 'project',
      () =>
        field(
          'Sidebar folder',
          kit.textInput({
            bindValue: group,
            maxLength: 60,
            placeholder: 'Optional folder name',
            'aria-label': 'Sidebar folder',
            onKeyDown: event => {
              if (event.key === 'Enter') void save()
            },
          }),
        ),
    ),
    field('Saved folders', folderChecklist(parts, { selected: () => folders.get(), toggle: toggleFolder, onAdded: onAddedFolder })),
    advancedBlock(parts, id, agent, {
      computer: () => computer.get(),
      setComputer: next => computer.set(next),
      budget: () => budget.get(),
      setBudget: next => budget.set(next),
    }),
    div(
      { class: 'flex w-full flex-col gap-2 border-t border-neutral-800 pt-3' },
      div(
        { class: 'flex w-full items-center justify-between gap-2' },
        kit.secondaryAction({ size: 'md', class: 'touch:h-10', onClick: pause }, () => (paused() ? 'Resume' : 'Pause')),
        kit.confirmButton({ action: { ...remove, label: 'Delete' }, size: 'md', class: 'touch:h-10' }),
      ),
      kit.primaryAction(
        { size: 'md', class: 'ui-sheet-primary w-full', disabled: () => saving.get(), onClick: () => void save() },
        () => (saving.get() ? 'Saving…' : 'Save'),
      ),
    ),
  )
}

function agentEditor(parts: Parts, subject: () => Subject, done: () => void) {
  return dynamicChild(
    derive(() => subject().session),
    id => editorForAgent(parts, id, done),
  )
}

export { agentEditor, isManagedAgent }
