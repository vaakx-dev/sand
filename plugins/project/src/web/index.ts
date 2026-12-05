import { pcsChange } from '@sand/devices-contract'
import { sshHostsChange, sshMachines } from '@sand/devices-ssh/contract'
import { palette } from '@sand/palette/contract'
import { settings } from '@sand/settings/contract'
import { lazySheetSlot, shell } from '@sand/ui-shell/contract'
import { projectsChange } from '@sand/web-client/contract'
import { pulse } from '@sand/reactive'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { projectAdd, type ProjectAdd } from '../contract'
import { newThreadSource, projectSource } from './add/source'
import { inject } from './context'
import { findSource } from './find/source'
import { projectsItem, rootItem } from './settings/items'

const loadAddSheet = () => import('./add/sheet')

const loadSettings = () => import('./settings/page')

export default definePlugin({
  name: 'project',
  description: 'Projects settings page, the Add project sheet, and palette items to add a project, go to a file or search the project',
  inject,
  apply(ctx) {
    const changes = pulse(ctx, [projectsChange, pcsChange, sshHostsChange], [shell, sshMachines])
    const sheet = lazySheetSlot(ctx, loadAddSheet)
    const settingsBody = () => {
      sheet.prefetch()
      return loadSettings().then(({ projectsPage }) => () => projectsPage(ctx, changes))
    }
    ctx.watch(settings, found => found?.page({ id: 'projects', label: 'Projects', icon: 'folder', group: 'workspace', order: 30, items: [projectsItem, rootItem], body: settingsBody }))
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
