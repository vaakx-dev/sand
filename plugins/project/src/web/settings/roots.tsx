import { Watch, reactView, Rows } from '@sand/web-client/web/contract'
import type { PcView } from '@sand/devices-contract'
import { derive, keys, sig, type Pulse, type Sig } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import { tildeHome } from '@sand/util'
import { absolute } from '../add/paths'
import type { ProjectsContext } from '../context'
import { rootItem } from './items'

function rootField(ctx: ProjectsContext, pc: Sig<PcView>, failed: Sig<string | undefined>) {
  const { textInput } = ctx.kit
  const device = pc.get().id
  let saved = tildeHome(ctx.savedFolders.place(device).root)
  const text = sig(saved)
  function commit() {
    const value = text.get().trim()
    if (!value || value === saved) return text.set(saved)
    const previous = saved
    saved = value
    failed.set(undefined)
    ctx.savedFolders.setRoot({ folder: absolute(value, ctx.savedFolders.place(device)), pc: device }, device).catch(() => {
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

function rootRow(ctx: ProjectsContext, pc: Sig<PcView>, several: () => boolean) {
  const { dot, errorText, settingsRow } = ctx.kit
  const failed = sig<string | undefined>(undefined)
  const online = pc.map(current => current.online)
  return settingsRow(
    {
      lead: reactView(
        <Watch<false | 'success' | 'neutral'> source={derive(() => several() && (online.get() ? 'success' : 'neutral'))}>
          {tone => (tone ? dot(tone) : null)}
        </Watch>,
      ),
      title: () => pc.get().name,
      detail: () => {
        const error = failed.get()
        if (error) return errorText(error)
        return online.get() ? '' : 'Offline'
      },
    },
    rootField(ctx, pc, failed),
  )
}

function rootsSection(ctx: ProjectsContext, changes: Pulse) {
  const { settingsSection } = ctx.kit
  const pcs = changes.read(() => ctx.pcs.list())
  const several = () => pcs.get().length > 1
  return settingsSection(
    { ...settingMark(rootItem.id), title: rootItem.label },
    reactView(
      <Rows<PcView> items={derive(() => pcs.get())} identify={pc => pc.id}>
        {pc => rootRow(ctx, pc, several)}
      </Rows>,
    ),
  )
}

export { rootsSection }
