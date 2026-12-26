import { draftPlaces } from '@sand/chat/contract'
import { draftsChange, drafts } from '@sand/composer/contract'
import { pcs, pcsChange, wire } from '@sand/devices-contract'
import { jobs, jobsChange } from '@sand/jobs/contract'
import { markdownLinks } from '@sand/markdown/contract'
import { palette } from '@sand/palette/contract'
import { pulse, sig } from '@sand/reactive'
import { byOrder } from '@sand/util'
import { kit } from '@sand/ui-kit/contract'
import { shell } from '@sand/ui-shell/contract'
import {
  agents,
  projects,
  projectsChange,
  savedFolders,
  savedFoldersChange,
  threads,
  threadsChange,
  type Thread,
} from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { changesModel } from './changes'
import { newThreads, threadRows, type RowPart } from './contract'
import { groupCache, listGroups, pageSize } from './groups'
import { EntryCache, threadEntries, threadRow } from './items/items'
import { RowLooks } from './items/looks'
import { chooseDraftPlace, lastPlace, newThread } from './launch/launch'
import { threadLinks } from './integrations/links'
import { sessionSource } from './palette/source'
import { wakeTimer } from './snooze/wake'

export default definePlugin({
  name: 'threads-home',
  description: "Threads in the sidebar grouped Threads, Working, Snoozed and Archived, newest first; New thread opens a new chat in the last saved folder, and its header picks another; New thread in Search; threads and saved folders in Search; thread links in chats drawn as their sidebar row",
  inject: { kit, wire, agents, savedFolders, threads, projects, shell },
  apply(ctx) {
    const events = pulse(
      ctx,
      [savedFoldersChange, projectsChange, threadsChange, pcsChange, draftsChange, jobsChange],
      [projects, pcs, drafts, jobs],
    )
    const changes = changesModel(ctx)
    const parts = {
      ctx,
      kit: ctx.kit,
      wire: ctx.wire,
      agents: ctx.agents,
      folders: ctx.savedFolders,
      threads: ctx.threads,
      projects: ctx.projects,
      shell: ctx.shell,
    }
    const limit = sig(pageSize)
    const more = () => limit.update(shown => shown + pageSize)
    const trail = sig<RowPart[]>([])
    const looks = new RowLooks()
    const cache = new EntryCache()
    const sources = () => ({ changes, trail: trail.get(), looks, cache })
    const rowOf = (thread: Thread) => threadRow(parts, thread, sources())
    const row = (id: string) => {
      events.version.get()
      const thread = ctx.threads.get(id)
      return thread && rowOf(thread)
    }
    ctx.provide(threadRows, {
      part(part) {
        trail.update(found => [...found, part].toSorted(byOrder))
        return () => trail.update(found => found.filter(other => other !== part))
      },
      row,
    })
    ctx.provide(draftPlaces, { choose: draft => chooseDraftPlace(parts, draft) })
    ctx.provide(newThreads, { place: () => lastPlace(parts), open: () => newThread(parts) })
    const action = { label: 'New thread', icon: 'plus' as const, run: () => void newThread(parts) }
    const reuse = groupCache()
    const groups = () => {
      events.version.get()
      return reuse(listGroups({
        id: 'active',
        label: 'Threads',
        entries: threadEntries(parts, sources()),
        action,
        ...(ctx.threads.known() && { empty: 'No threads yet.' }),
        archived: { limit: limit.get(), more },
      }))
    }
    ctx.effect(() => ctx.shell.section({ id: 'threads', order: 20, groups }))
    ctx.watch(markdownLinks, found => found?.scheme(threadLinks({ shell: ctx.shell, row })))
    ctx.watch(palette, found => found?.source(sessionSource({ ...parts, rowOf }, ctx.kit)))
    wakeTimer(ctx, ctx.threads, events.bump)
  },
})
