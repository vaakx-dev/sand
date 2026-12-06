import { pcsChange } from '@sand/devices-contract'
import { sshHostsChange, sshMachines } from '@sand/devices-ssh/contract'
import { palette } from '@sand/palette/contract'
import { pulse } from '@sand/reactive'
import { settings } from '@sand/settings/contract'
import { lazySheetSlot, shell } from '@sand/ui-shell/contract'
import { joinDisposers } from '@sand/util'
import { projectsChange } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { projectAdd, type ProjectAdd } from '../contract'
import { newThreadSource, projectSource } from './add/source'
import { inject } from './context'
import { findSource } from './find/source'
import { foldersItem, rootItem } from './settings/items'
import { savedFoldersStore } from './settings/store'

const loadAddSheet = () => import('./add/sheet')

const loadSettings = () => import('./settings/page')

export default definePlugin({
  name: 'project',
  description: 'Saved Folders settings page, folder shortcuts per PC, and palette items to go to a file or search',
  inject,
  apply(ctx) {
    const changes = pulse(ctx, [projectsChange, pcsChange, sshHostsChange], [shell, sshMachines])
    const store = savedFoldersStore(ctx)
    const sheet = lazySheetSlot(ctx, loadAddSheet)
    const settingsBody = () => loadSettings().then(({ savedFoldersPage }) => () => savedFoldersPage(ctx, store, changes))
    ctx.watch(settings, found =>
      found?.page({
        id: 'folders',
        label: 'Saved Folders',
        icon: 'folder',
        group: 'workspace',
        order: 30,
        items: [foldersItem, rootItem],
        body: settingsBody,
      }),
    )
    ctx.watch(palette, found => found?.source(findSource(ctx)))
    ctx.watch(shell, frame => {
      if (!frame) return
      const adder: ProjectAdd = { open: options => sheet.open(({ addSheet }) => addSheet(ctx, changes, options)) }
      const add = () => adder.open()
      return joinDisposers(
        ctx.provide(projectAdd, adder),
        ctx.watch(palette, found => found?.source(projectSource(add))),
        ctx.watch(palette, found => found?.source(newThreadSource(add))),
      )
    })
  },
})
