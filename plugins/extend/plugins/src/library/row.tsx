import { When, type DomContent as Child, reactView, slot } from '@sand/web-client/web/contract'
import type { PluginEntry } from '@sand/host-plugin-library/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { tildeHome } from '@sand/util'
import { sig, type Sig } from '@sand/reactive'
import { originLabels } from './filter'
import { pluginMenu, restoreAction } from './menu'

export interface RowActions {
  busy: () => boolean
  failure(name: string): string | undefined
  offNeeds(name: string): string[] | undefined
  historyToggle(key: string, open: Sig<boolean>): Child
  historyDetail(key: string, open: Sig<boolean>): Child
  hasHistory(key: string): boolean
  copy(text: string): () => Promise<boolean>
  customise(plugin: PluginEntry): void
  restore(plugin: PluginEntry): Promise<unknown>
  keep(plugin: PluginEntry): void
}

const restoreButton = ({ confirmButton }: Kit, plugin: PluginEntry, actions: RowActions) =>
  confirmButton({ action: restoreAction(plugin, actions), disabled: actions.busy })

const control = (kit: Kit, plugin: PluginEntry, actions: RowActions) => {
  const { quietButton } = kit
  if (plugin.origin === 'builtin') return quietButton({ size: 'sm', disabled: actions.busy, onClick: () => actions.customise(plugin) }, 'Customise')
  if (plugin.origin === 'customised' && !plugin.changed) return restoreButton(kit, plugin, actions)
  return null
}

const detail = (plugin: PluginEntry) => (plugin.origin === 'customised' ? tildeHome(plugin.folder) : '')

const changedNote = (kit: Kit, plugin: PluginEntry, actions: RowActions) =>
  kit.rowWarning(
    'The built-in changed since you customised it',
    kit.quietButton({ size: 'sm', disabled: actions.busy, onClick: () => actions.keep(plugin) }, 'Keep mine'),
    restoreButton(kit, plugin, actions),
  )

const failureNote = ({ codeBlock, rowDetail }: Kit, plugin: PluginEntry, actions: RowActions) => {
  const failure = () => actions.failure(plugin.name) ?? ''
  return reactView(
    <When source={() => actions.failure(plugin.name) !== undefined}>
      {() => rowDetail(codeBlock({ danger: true, copy: failure }, () => tildeHome(failure())))}
    </When>,
  )
}

const offReason = (plugin: PluginEntry, actions: RowActions) => {
  const needs = () => actions.offNeeds(plugin.name) ?? []
  return reactView(<When source={() => needs().length > 0}>{() => <div>{slot(() => `Needs ${needs().join(', ')}, off in sand.toml`)}</div>}</When>)
}

const marks = ({ badge, metaLine }: Kit, plugin: PluginEntry, actions: RowActions) => [
  plugin.origin === 'builtin' ? null : metaLine(originLabels[plugin.origin]),
  reactView(<When source={() => actions.offNeeds(plugin.name) !== undefined}>{() => metaLine('Off')}</When>),
  reactView(<When source={() => actions.failure(plugin.name) !== undefined}>{() => badge('danger', "Couldn't load")}</When>),
]

export const pluginRow = (kit: Kit, plugin: PluginEntry, actions: RowActions) => {
  const { contextMenu, expandRow, settingsRow } = kit
  const menu = contextMenu()
  const history = sig(false)
  const key = `plugins/${plugin.name}`
  const tracked = plugin.origin !== 'builtin'
  const spec = () => pluginMenu(plugin, actions, history)
  return expandRow(
    {},
    menu.view(),
    settingsRow(
      { ...menu.target(spec), title: plugin.name, detail: [detail(plugin), offReason(plugin, actions)] },
      ...marks(kit, plugin, actions),
      tracked ? actions.historyToggle(key, history) : null,
      control(kit, plugin, actions),
      menu.button(spec),
    ),
    plugin.changed ? changedNote(kit, plugin, actions) : null,
    failureNote(kit, plugin, actions),
    tracked ? actions.historyDetail(key, history) : null,
  )
}
