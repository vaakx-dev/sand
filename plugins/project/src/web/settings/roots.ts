import type { PcView } from '@sand/devices-contract'
import type { Pulse } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import { tildeHome } from '@sand/util'
import { derive, dynamicChild, keys, sig, type Sig } from '@vaakx-dev/vrui'
import { absolute } from '../add/paths'
import type { ProjectsContext } from '../context'
import { rootItem } from './items'
import type { SavedFoldersStore } from './store'

function rootField(ctx: ProjectsContext, store: SavedFoldersStore, pc: Sig<PcView>, failed: Sig<string | undefined>) {
  const { textInput } = ctx.kit
  const device = pc.get().id
  let saved = tildeHome(store.place(device).root)
  const text = sig(saved)
  function commit() {
    const value = text.get().trim()
    if (!value || value === saved) return text.set(saved)
    const previous = saved
    saved = value
    failed.set(undefined)
    store.setRoot(absolute(value, store.place(device)), device).catch(() => {
      saved = previous
      text.set(previous)
      failed.set(`Couldn't use ${tildeHome(value)}`)
    })
  }
  return textInput({
    class: 'w-64 max-w-full',
    bindValue: text,
    disabled: () => !pc.get().online,
    'aria-label': () => `Default folder location on ${pc.get().name}`,
    onKeyDown: keys({ Enter: commit }),
    onBlur: commit,
  })
}

function rootRow(ctx: ProjectsContext, store: SavedFoldersStore, pc: Sig<PcView>, several: () => boolean) {
  const { dot, errorText, settingsRow } = ctx.kit
  const failed = sig<string | undefined>(undefined)
  const online = pc.map(current => current.online)
  return settingsRow(
    {
      lead: dynamicChild(
        derive(() => several() && (online.get() ? 'success' : 'neutral')),
        tone => (tone ? dot(tone) : null),
      ),
      title: () => pc.get().name,
      detail: () => {
        const error = failed.get()
        if (error) return errorText(error)
        return online.get() ? '' : 'Offline'
      },
    },
    rootField(ctx, store, pc, failed),
  )
}

function rootsSection(ctx: ProjectsContext, store: SavedFoldersStore, changes: Pulse) {
  const { rowList, settingsSection } = ctx.kit
  const pcs = changes.read(() => ctx.pcs.list())
  const several = () => pcs.get().length > 1
  return settingsSection(
    { ...settingMark(rootItem.id), title: rootItem.label },
    rowList(pcs, pc => pc.id, pc => rootRow(ctx, store, pc, several)),
  )
}

export { rootsSection }
