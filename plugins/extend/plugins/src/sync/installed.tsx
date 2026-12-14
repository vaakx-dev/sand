import { When, Rows, reactView } from '@sand/web-client/web/contract'
import type { InstalledPlugin } from '@sand/host-plugin-sync/contract'
import { settingMark } from '@sand/settings/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { plural } from '@sand/util'
import { derive, type Sig } from '@sand/reactive'
import { sharingItem } from '../items'
import type { SyncSource } from './source'

const pluginRow = ({ settingsRow, toggleSwitch }: Kit, source: SyncSource, plugin: Sig<InstalledPlugin>) => {
  const shared = () => !plugin.get().local
  return settingsRow(
    { title: () => plugin.get().name, detail: () => (shared() ? plural(plugin.get().files, 'file') : 'Only on this PC') },
    toggleSwitch({
      on: shared,
      'aria-label': () => `Share ${plugin.get().name} with your other PCs`,
      disabled: () => source.busy.get() !== undefined,
      onClick: () => void source.setLocal(plugin.get().name, shared()),
    }),
  )
}

export const installedSection = (kit: Kit, source: SyncSource) => {
  const { emptyState, loadingState, settingsSection } = kit
  const plugins = derive(() => source.state.get()?.plugins ?? [])
  return reactView(
    <When source={source.shared}>
      {() =>
        settingsSection(
          { ...settingMark(sharingItem.id), title: 'Sharing with your other PCs' },
          reactView(
            <Rows items={plugins} identify={plugin => plugin.name}>
              {plugin => pluginRow(kit, source, plugin)}
            </Rows>,
          ),
          reactView(<When source={() => source.state.get() === undefined}>{() => loadingState({ flush: true })}</When>),
          reactView(<When source={() => source.state.get()?.plugins.length === 0}>{() => emptyState({ text: 'No customised or added plugins' })}</When>),
        )
      }
    </When>,
  )
}
