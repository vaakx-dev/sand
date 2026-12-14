import type { SavedFolder } from '@sand/folders/contract'
import { slot, When, Rows } from '@sand/web-client/web/contract'
import { derive, sig } from '@sand/reactive'
import type { Parts } from '../parts'

interface FolderChecklistOptions {
  selected(): string[]
  toggle(folderId: string): void
  onAdded?(folder: SavedFolder): void
}

function folderPath(folder: SavedFolder, device: string | undefined) {
  if (device && folder.folders[device]) return folder.folders[device]
  return Object.values(folder.folders)[0] ?? ''
}

function addFolderBar(parts: Parts, onAdded?: (folder: SavedFolder) => void) {
  const { kit } = parts.ctx
  const path = sig('')
  const adding = sig(false)

  const submit = async () => {
    const trimmed = path.get().trim()
    if (!trimmed || adding.get()) return
    adding.set(true)
    try {
      const created = await parts.toasts.attempt('Couldn’t add folder', () => parts.store.savedFolders.add({ folder: trimmed }))
      if (created) {
        path.set('')
        onAdded?.(created)
      }
    } finally {
      adding.set(false)
    }
  }

  return (
    <div className="flex items-center gap-2">
      {slot(
        kit.textInput({
          bindValue: path,
          placeholder: 'Add folder path…',
          'aria-label': 'Add folder path',
          class: 'flex-1',
          onKeyDown: event => {
            if (event.key === 'Enter') void submit()
          },
        }),
      )}
      {slot(kit.secondaryAction({ disabled: () => !path.get().trim() || adding.get(), onClick: () => void submit() }, () => (adding.get() ? 'Adding…' : 'Add')))}
    </div>
  )
}

function folderChecklist(parts: Parts, { selected, toggle, onAdded }: FolderChecklistOptions) {
  const { kit } = parts.ctx
  const available = derive(() => (parts.store.savedFolders.list.get()?.folders ?? []).filter(folder => !folder.archived))
  const device = () => parts.store.savedFolders.list.get()?.device

  return (
    <div className="flex flex-col gap-2">
      <When source={() => available.get().length > 0}>
        {() => (
          <div className="-mx-2 flex flex-col gap-1">
            <Rows items={available} identify={folder => folder.id}>
              {folder =>
                kit.checkRow({
                  surface: 'raised',
                  title: () => folder.get().name,
                  meta: () => folderPath(folder.get(), device()),
                  checked: () => selected().includes(folder.get().id),
                  onToggle: () => toggle(folder.get().id),
                })
              }
            </Rows>
          </div>
        )}
      </When>
      <When source={() => available.get().length === 0}>{() => kit.secondaryText('No saved folders yet.')}</When>
      {slot(addFolderBar(parts, onAdded))}
    </div>
  )
}

function foldersBlock(parts: Parts, id: string, selected: () => string[]) {
  const toggle = (folderId: string) => {
    const current = selected()
    const next = current.includes(folderId) ? current.filter(item => item !== folderId) : [...current, folderId]
    void parts.toasts.attempt('Couldn’t update folders', () => parts.store.update(id, { folders: next }))
  }
  const onAdded = (folder: SavedFolder) => {
    const current = selected()
    if (!current.includes(folder.id)) {
      void parts.toasts.attempt('Couldn’t update folders', () => parts.store.update(id, { folders: [...current, folder.id] }))
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="ui-section-head text-neutral-400">Saved folders</div>
      {slot(folderChecklist(parts, { selected, toggle, onAdded }))}
    </div>
  )
}

export { folderChecklist, foldersBlock }
