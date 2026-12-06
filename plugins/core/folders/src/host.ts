import { thisPc } from '@sand/devices-contract'
import { hostOptions } from '@sand/host-daemon/contract'
import { hub } from '@sand/host-hub/contract'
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
  savedFolders,
} from './contract'
import { createFolderStore } from './store'

export default definePlugin({
  name: 'folders',
  description: 'Saved folders registry and cross-PC folder map on the host',
  inject: { hostOptions, hub, thisPc },
  async apply(ctx) {
    const store = await createFolderStore({
      home: ctx.hostOptions.home,
      device: ctx.thisPc.id,
      onChange: list => ctx.hub.broadcast(foldersChangeWire, list),
    })
    ctx.provide(savedFolders, store)
    ctx.effect(() =>
      joinDisposers(
        ctx.hub.greet(helloFolders, () => store.list(), { fresh: false }),
        ctx.hub.handle(folderList, () => store.list()),
        ctx.hub.handle(folderAdd, input => store.add(input)),
        ctx.hub.handle(folderUpdate, input => store.update(input)),
        ctx.hub.handle(folderRemove, input => store.remove(input)),
        ctx.hub.handle(folderRoot, input => store.root(input)),
        ctx.hub.handle(runtimeFolderList, () => store.list()),
        ctx.hub.handle(runtimeFolderAdd, input => store.add(input)),
        ctx.hub.handle(runtimeFolderUpdate, input => store.update(input)),
        ctx.hub.handle(runtimeFolderRemove, input => store.remove(input)),
        ctx.hub.handle(runtimeFolderRoot, input => store.root(input)),
      ),
    )
  },
})
