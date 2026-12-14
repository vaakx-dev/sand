import { When, Rows, Watch, reactView, slot } from '@sand/web-client/web/contract'
import type { PluginEntry } from '@sand/host-plugin-library/contract'
import { settingMark } from '@sand/settings/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, type Sig } from '@sand/reactive'
import { type AreaGroup, pluginFilter, type PluginFilter } from './filter'
import { pluginRow, type RowActions } from './row'
import { catalogItem } from '../items'
import type { LibrarySource } from './source'

const rowKey = (plugin: PluginEntry) => JSON.stringify(plugin)

const areaSection = (kit: Kit, group: Sig<AreaGroup>, actions: RowActions) => {
  const { settingsSection } = kit
  return settingsSection(
    { title: () => group.get().title },
    reactView(
      <Rows<PluginEntry> items={derive(() => group.get().plugins)} identify={plugin => plugin.name}>
        {plugin => reactView(<Watch source={plugin.map(rowKey)}>{() => pluginRow(kit, plugin.get(), actions)}</Watch>)}
      </Rows>,
    ),
  )
}

const toolbar = ({ searchField, segmented }: Kit, filter: PluginFilter) =>
  reactView(
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex min-w-48 flex-1">
        {slot(searchField({ placeholder: 'Search plugins', 'aria-label': 'Search plugins', bindValue: filter.query }))}
      </div>
      <Watch source={filter.choices}>
        {choices => (choices.length ? segmented(choices, filter.active, value => filter.origin.set(value), { label: 'Show' }) : null)}
      </Watch>
    </div>,
  )

export const catalogSection = (kit: Kit, source: LibrarySource, actions: RowActions) => {
  const { emptyState, loadingState } = kit
  const filter = pluginFilter(source, kit)
  return reactView(
    <div {...settingMark(catalogItem.id)} className="flex flex-col gap-4">
      {slot(toolbar(kit, filter))}
      <div className="flex flex-col gap-6">
        <Rows items={filter.groups} identify={group => group.area}>
          {group => areaSection(kit, group, actions)}
        </Rows>
      </div>
      <When source={filter.loading}>{() => loadingState()}</When>
      <When source={() => !filter.loading.get() && filter.groups.get().length === 0}>
        {() => emptyState({ text: 'Nothing matches.', action: { label: 'Clear search', run: filter.clear } })}
      </When>
    </div>,
  )
}
