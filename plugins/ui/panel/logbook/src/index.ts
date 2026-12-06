import { wire, wireHello } from '@sand/devices-contract'
import { folderList, foldersChangeWire, helloFolders, type SavedFolder } from '@sand/folders/contract'
import { logbookChanged } from '@sand/logbook/contract'
import { markdown } from '@sand/markdown/contract'
import { panel } from '@sand/panel/contract'
import { pulse } from '@sand/reactive'
import { kit } from '@sand/ui-kit/contract'
import type { Subject } from '@sand/ui-shell/contract'
import { sig } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { logbookView } from './view'

const normalizePath = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

const folderForCwd = (folders: SavedFolder[], cwd: string | undefined): string | undefined => {
  if (!cwd) return undefined
  const target = normalizePath(cwd)
  let bestId: string | undefined
  let bestLength = -1
  for (const folder of folders) {
    for (const root of Object.values(folder.folders)) {
      const normalized = normalizePath(root)
      if (!normalized) continue
      const matches = target === normalized || target.startsWith(`${normalized}/`)
      if (matches && normalized.length > bestLength) {
        bestId = folder.id
        bestLength = normalized.length
      }
    }
  }
  return bestId
}

export default definePlugin({
  name: 'panel-logbook',
  description: "The side panel's Logbook tab: the dated record of finished work for the chat's folder, searchable, with each entry editable",
  inject: { panel, kit, markdown, wire },
  apply(ctx) {
    const logbook = pulse(ctx, [wireHello])
    const savedFolders = sig<SavedFolder[]>([])

    const syncFolders = () => {
      const fromHello = ctx.wire.hello(helloFolders)
      if (fromHello) {
        savedFolders.set(fromHello.folders.filter(folder => !folder.archived))
        return
      }
      if (!ctx.wire.ready()) return
      void ctx.wire.call(folderList, {}).then(
        list => savedFolders.set(list.folders.filter(folder => !folder.archived)),
        error => ctx.report(error),
      )
    }

    syncFolders()
    ctx.on(wireHello, syncFolders)
    ctx.effect(() =>
      ctx.wire.on(foldersChangeWire, list => savedFolders.set(list.folders.filter(folder => !folder.archived))),
    )
    ctx.effect(() => ctx.wire.on(logbookChanged, logbook.bump))

    const homeOf = ({ cwd }: Subject) => folderForCwd(savedFolders.get(), cwd)
    const folderChoices = () => savedFolders.get().map(folder => ({ id: folder.id, name: folder.name }))
    const folderName = (id: string) => savedFolders.get().find(folder => folder.id === id)?.name

    const render = (subject: () => Subject) =>
      logbookView({
        kit: ctx.kit,
        markdown: ctx.markdown,
        wire: ctx.wire,
        report: error => ctx.report(error),
        version: () => logbook.version.get(),
        home: () => homeOf(subject()),
        projects: folderChoices,
        projectName: folderName,
      })

    ctx.effect(() =>
      ctx.panel.tab({
        id: 'logbook',
        label: 'Logbook',
        icon: 'book',
        order: 20,
        shows: () => true,
        render,
      }),
    )
  },
})
