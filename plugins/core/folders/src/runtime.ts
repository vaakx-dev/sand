import { cli } from '@sand/config/contract'
import { loadPcIdentity } from '@sand/devices-identity/pc'
import { hostChannel } from '@sand/host-runtimes/contract'
import { server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import {
  folderAdd,
  folderList,
  folderRemove,
  folderRoot,
  foldersChangeWire,
  folderUpdate,
  helloFolders,
  runtimeFolderAdd,
  runtimeFolderList,
  runtimeFolderRemove,
  runtimeFolderRoot,
  runtimeFolderUpdate,
  type SavedFolderList,
  type SavedFolders,
  savedFolders,
} from './contract'
import { createFolderStore } from './store'

export default definePlugin({
  name: 'folders',
  description: 'Saved folders service and wire handlers in the runtime',
  inject: { cli },
  async apply(ctx) {
    const { home } = ctx.cli
    const identity = await loadPcIdentity(home)
    let latest: SavedFolderList | undefined

    const broadcast = (list: SavedFolderList) => {
      latest = list
      ctx.get(server)?.broadcast(foldersChangeWire, list)
    }

    const local = await createFolderStore({
      home,
      device: identity.id,
      onChange: list => {
        if (!ctx.get(hostChannel)) broadcast(list)
      },
    })

    ctx.watch(hostChannel, host => {
      if (!host) return
      void host
        .call(runtimeFolderList, {})
        .then(list => {
          latest = list
        })
        .catch(error => ctx.report(error))
      return host.on(foldersChangeWire, list => broadcast(list))
    })

    const service: SavedFolders = {
      list: () => latest ?? local.list(),
      get: id => (latest ? latest.folders.find(folder => folder.id === id) : local.get(id)),
      add: async input => {
        const host = ctx.get(hostChannel)
        if (!host) return local.add(input)
        const added = await host.call(runtimeFolderAdd, input)
        latest = await host.call(runtimeFolderList, {})
        return added
      },
      update: async input => {
        const host = ctx.get(hostChannel)
        if (!host) return local.update(input)
        const updated = await host.call(runtimeFolderUpdate, input)
        latest = await host.call(runtimeFolderList, {})
        return updated
      },
      remove: async input => {
        const host = ctx.get(hostChannel)
        if (!host) return local.remove(input)
        const removed = await host.call(runtimeFolderRemove, input)
        latest = await host.call(runtimeFolderList, {})
        return removed
      },
      root: async input => {
        const host = ctx.get(hostChannel)
        if (!host) return local.root(input)
        const result = await host.call(runtimeFolderRoot, input ?? {})
        latest = await host.call(runtimeFolderList, {})
        return result
      },
    }

    ctx.provide(savedFolders, service)

    ctx.watch(server, found => {
      if (!found) return
      return joinDisposers(
        found.hello(helloFolders, () => service.list()),
        found.handle(folderList, () => service.list()),
        found.handle(folderAdd, input => service.add(input)),
        found.handle(folderUpdate, input => service.update(input)),
        found.handle(folderRemove, input => service.remove(input)),
        found.handle(folderRoot, input => service.root(input)),
      )
    })
  },
})
