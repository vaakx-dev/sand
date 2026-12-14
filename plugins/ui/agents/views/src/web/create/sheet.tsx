import type { SavedFolder } from '@sand/folders/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { slot, Watch } from '@sand/web-client/web/contract'
import { sig } from '@sand/reactive'
import type { HybridContent as Child } from '@sand/ui'
import type { CreateOptions, Parts } from '../parts'
import { folderChecklist } from '../profile/folders'

function labelable(control: Child) {
  return control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement
}

function sectionField(heading: Child, control: Child) {
  const Tag = labelable(control) ? 'label' : 'div'
  return (
    <Tag className="flex min-w-0 flex-col gap-2">
      <span className="ui-section-head text-neutral-400">{slot(heading)}</span>
      {slot(control)}
    </Tag>
  )
}

function newBotSheet(parts: Parts, options?: CreateOptions): SheetSpec {
  const { kit } = parts.ctx
  const work = sig('')
  const name = sig('')
  const group = sig(options?.group ?? '')
  const folders = sig<string[]>([])
  const moreOpen = sig(Boolean(options?.group))
  const ready = () => Boolean(work.get().trim() || name.get().trim())

  const toggleFolder = (folderId: string) => folders.update(current => (current.includes(folderId) ? current.filter(id => id !== folderId) : [...current, folderId]))

  const onAddedFolder = (folder: SavedFolder) => folders.update(current => (current.includes(folder.id) ? current : [...current, folder.id]))

  const create = (close: () => void) => {
    const trimmedName = name.get().trim()
    const trimmedGroup = group.get().trim()
    const selectedFolders = folders.get()
    const tempId = parts.store.startCreate(
      {
        role: 'bot',
        ...(trimmedName && { name: trimmedName }),
        ...(trimmedGroup && { group: trimmedGroup }),
        ...(selectedFolders.length > 0 && { folders: selectedFolders }),
      },
      work.get().trim(),
    )
    close()
    parts.open(tempId)
  }

  return {
    label: 'New bot',
    title: 'New bot',
    body: () => (
      <div className="flex flex-col gap-5 pt-2">
        {slot(
          sectionField(
            'What should it take care of?',
            kit.textArea({
              bindValue: work,
              rows: 3,
              maxLength: 20_000,
              placeholder: 'Plan my week and keep my inbox tidy.',
              onMount: node => node.focus(),
            }),
          ),
        )}
        {slot(sectionField('Name', kit.textInput({ bindValue: name, maxLength: 60, placeholder: 'Optional' })))}
        <div className="sm:hidden">
          {slot(
            kit.quietButton(
              {
                size: 'md',
                surface: 'group',
                class: 'w-full justify-between touch:h-10',
                'aria-expanded': () => String(moreOpen.get()),
                onClick: moreOpen.toggle(),
              },
              'More options',
              kit.chevron(() => moreOpen.get()),
            ),
          )}
        </div>
        <Watch source={() => [moreOpen.get() ? 'flex' : 'hidden sm:flex', 'flex-col gap-5']}>
          {look => (
            <div className={look.filter(Boolean).join(' ')}>
              {slot(sectionField('Sidebar folder', kit.textInput({ bindValue: group, maxLength: 60, placeholder: 'Optional' })))}
              {slot(sectionField('Saved folders', folderChecklist(parts, { selected: () => folders.get(), toggle: toggleFolder, onAdded: onAddedFolder })))}
            </div>
          )}
        </Watch>
      </div>
    ),
    foot: close => kit.primaryAction({ class: 'ui-control ui-sheet-primary w-full', disabled: () => !ready(), onClick: () => create(close) }, 'Create bot'),
  }
}

export { newBotSheet }
