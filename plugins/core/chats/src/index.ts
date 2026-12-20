import { media } from '@sand/media/contract'
import { paths } from '@sand/paths/contract'
import { projectFiles } from '@sand/project/contract'
import { runtimeRelease } from '@sand/host-runtimes/contract'
import { ledger, phase } from '@sand/ledger/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { sessionBusy, sessionClosing, sessionEntry, sessionRemove, sessions, sessionArchive, sessionUpdate } from './contract'
import { migrateChats } from './schema'
import { usedMedia } from './media/used'
import { createStore } from './store'

export default definePlugin({
  name: 'chats',
  description: "Stores each project's threads, their subagents and quick task chats, in SQLite",
  inject: { paths, projectFiles, media, ledger },
  async apply(ctx) {
    const { home } = ctx.paths
    const finish = phase('boot.chats')
    migrateChats(ctx.ledger)
    const { db } = ctx.ledger
    ctx.effect(() => ctx.media.inUse(usedMedia(db)))
    const store = createStore(ctx.ledger, {
      hooks: {
        entry: (session, entry) => ctx.emit(sessionEntry, session, entry),
        update: session => ctx.emit(sessionUpdate, session),
        archive: session => ctx.emit(sessionArchive, session),
        remove: id => ctx.emit(sessionRemove, id),
      },
      busy: async session => (await ctx.bail(sessionBusy, session)) ?? false,
      closing: session => ctx.bail(sessionClosing, session),
      projectOf: cwd => ctx.projectFiles.ofFolder(cwd),
      knownProject: id => ctx.projectFiles.copies().some(copy => copy.project === id),
      scratch: id => join(home, 'scratch', id),
    })
    await store.warm()
    ctx.provide(sessions, store.sessions)
    finish()
    ctx.on(runtimeRelease, ids => ids.forEach(store.forget))
  },
})
