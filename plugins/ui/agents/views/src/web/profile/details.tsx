import { agentUpdatePatch, type AgentSummary, type AgentUpdatePatch, type Computer } from '@sand/agents/contract'
import { pageZod } from '@sand/host-hub/contract'
import type { SavedFolder } from '@sand/folders/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { When, Watch } from '@sand/web-client/web/contract'
import { sig } from '@sand/reactive'
import type { ReactNode as Child } from 'react'
import { deleteAction, switchRole } from '../actions'
import type { Parts } from '../parts'
import { agentName } from '../work'
import { advancedBlock } from './advanced'
import { folderChecklist } from './folders'

type AgentRef = () => AgentSummary | undefined
type EditableRole = 'thread' | 'bot'

const ROLE_CHOICES: { value: EditableRole; label: string }[] = [
  { value: 'thread', label: 'Thread' },
  { value: 'bot', label: 'Bot' },
]

function nameOf(agent: AgentRef) {
  return agentName(agent() ?? {})
}

function isTopLevel(role: AgentSummary['role'] | undefined): role is EditableRole {
  return role === 'thread' || role === 'bot'
}

function arraysEqual(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((item, index) => item === right[index])
}

function editorForAgent(parts: Parts, id: string, done: () => void) {
  const { kit } = parts.ctx
  const agent = () => parts.store.find(id)
  const initial = agent()

  const name = sig(initial?.name ?? '')
  const role = sig<EditableRole>(isTopLevel(initial?.role) ? initial.role : 'bot')
  const group = sig(initial?.group ?? '')
  const folders = sig<string[]>([...(initial?.folders ?? [])])
  const computer = sig<Computer>(initial?.computer ?? 'none')
  const budget = sig(String(initial?.budget ?? ''))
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
      const limit = budget.get().trim().replace(/^\$/, '')
      const nextBudget = limit ? Number(limit) : null
      if (nextBudget !== current.budget) patch.budget = nextBudget

      let latest = current
      if (Object.keys(patch).length > 0) {
        const updated = await parts.toasts.attempt('Couldn’t save changes', async () => {
          if (patch.budget !== undefined && !agentUpdatePatch(await pageZod()).safeParse({ budget: patch.budget }).success) {
            throw new Error('Enter a valid monthly limit or leave it blank.')
          }
          return parts.store.update(id, patch)
        })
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
  const pause = () => void parts.toasts.attempt(`Couldn’t ${paused() ? 'resume' : 'pause'} ${nameOf(agent)}`, () => parts.store.update(id, { paused: !paused() }))
  const remove = deleteAction(parts, id, nameOf(agent))

  const field = (label: string, control: Child) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="ui-section-head">{label}</div>
      {control}
    </div>
  )

  return (
    <div className="flex min-w-0 flex-col gap-3 p-2">
      {field(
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
      )}
      <When source={() => isTopLevel(agent()?.role)}>
        {() =>
          field(
            'Role',
            kit.segmented<EditableRole>(
              ROLE_CHOICES,
              () => role.get(),
              next => role.set(next),
              { label: 'Role', fill: true },
            ),
          )
        }
      </When>
      <When source={() => role.get() === 'bot'}>
        {() =>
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
          )
        }
      </When>
      {field('Saved folders', folderChecklist(parts, { selected: () => folders.get(), toggle: toggleFolder, onAdded: onAddedFolder }))}
      {advancedBlock(parts, agent, {
        computer: () => computer.get(),
        setComputer: next => computer.set(next),
        budget,
      })}
      <div className="flex w-full flex-col gap-2 border-t border-neutral-800 pt-3">
        <div className="flex w-full items-center justify-between gap-2">
          {kit.secondaryAction({ size: 'md', class: 'touch:h-10', onClick: pause }, () => (paused() ? 'Resume' : 'Pause'))}
          {kit.confirmButton({ action: { ...remove, label: 'Delete' }, size: 'md', class: 'touch:h-10' })}
        </div>
        {kit.primaryAction({ size: 'md', class: 'ui-sheet-primary w-full', disabled: () => saving.get(), onClick: () => void save() }, () => (saving.get() ? 'Saving…' : 'Save'))}
      </div>
    </div>
  )
}

function agentEditor(parts: Parts, subject: () => Subject, done: () => void) {
  return <Watch source={() => subject().session}>{id => editorForAgent(parts, id, done)}</Watch>
}

export { agentEditor }
