import type { ThreadChanges } from '@sand/changes/contract'
import { draftRoute } from '@sand/chat/contract'
import { drafts, type Drafts, type ThreadDraft } from '@sand/composer/contract'
import type { Status } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'
import { threadRouteKind, type ClientAgents, type ProjectShown, type Thread } from '@sand/web-client/contract'
import { changeStatus, type Changes } from '../changes'
import { listedThread, type RowPart } from '../contract'
import type { ListEntry } from '../groups'
import { awayPcName } from '../palette/places'
import { isBack, snoozedUntil } from '../snooze/actions'
import { backLabel } from '../snooze/when'
import { runningJobs, type JobsOf } from './jobs'
import type { RowLooks } from './looks'
import { draftMenu, threadMenu, type MenuParts } from './menu'

export type Entry = ListEntry

const positionOf = (thread: Thread) => thread.info.position ?? thread.info.created

function isThreadRole(thread: Thread, agents?: Pick<ClientAgents, 'roleOf'>) {
  if (!listedThread(thread) || thread.info.parent) return false
  const role = agents?.roleOf(thread.id)
  return role === undefined || role === 'thread'
}

export const visibleThreads = (threads: Thread[], agents?: Pick<ClientAgents, 'roleOf'>) =>
  threads.filter(thread => isThreadRole(thread, agents)).sort((a, b) => positionOf(b) - positionOf(a))

const statusOf = (thread: Thread, jobs: number, change: ThreadChanges | undefined): Status | undefined => {
  if (thread.waiting || thread.childWaiting) return 'waiting'
  if (thread.running || jobs) return 'running'
  return changeStatus(change)
}

const sameEntry = (a: ListEntry, b: ListEntry) =>
  a.moved === b.moved &&
  a.snoozed === b.snoozed &&
  a.archived === b.archived &&
  a.pinned === b.pinned &&
  a.row.id === b.row.id &&
  a.row.label === b.row.label &&
  a.row.end === b.row.end &&
  a.row.at === b.row.at &&
  a.row.status === b.row.status &&
  a.row.trail === b.row.trail &&
  a.row.place?.label === b.row.place?.label &&
  a.row.place?.mark === b.row.place?.mark &&
  a.row.to.kind === b.row.to.kind &&
  a.row.to.id === b.row.to.id

export class EntryCache {
  private entries = new Map<string, ListEntry>()
  private ordered: ListEntry[] = []

  reuse(next: ListEntry[]): ListEntry[] {
    const kept = new Map<string, ListEntry>()
    const result = next.map(entry => {
      const previous = this.entries.get(entry.row.id)
      const chosen = previous && sameEntry(previous, entry) ? previous : entry
      kept.set(chosen.row.id, chosen)
      return chosen
    })
    if (result.length === this.ordered.length && result.every((entry, index) => entry === this.ordered[index])) return this.ordered
    this.entries = kept
    this.ordered = result
    return result
  }
}

export interface RowSources {
  changes: Changes
  trail: RowPart[]
  looks: RowLooks
  cache?: EntryCache
}

const projectPlaceOf = (parts: MenuParts, looks: RowLooks, project: ProjectShown) => ({
  label: project.name,
  mark: looks.mark(parts.kit, project),
})

const placeOf = (parts: MenuParts, looks: RowLooks, project: ProjectShown, device: string) => {
  const place = projectPlaceOf(parts, looks, project)
  return { ...place, label: [place.label, awayPcName(parts.ctx, device)].filter(Boolean).join(' · ') }
}

const threadEntry = (parts: MenuParts, thread: Thread, jobsOf: JobsOf, { changes, trail, looks }: RowSources): ListEntry => {
  const change = changes.get(thread.id)
  const project = parts.projects.shown({ path: thread.info.cwd, device: thread.device, project: thread.info.project, quick: thread.info.kind === 'quick' })
  const { jobs, since } = jobsOf(thread.id)
  const snoozed = snoozedUntil(thread)
  const started = thread.running ? thread.started : since
  return {
    row: {
      id: thread.id,
      label: thread.info.title || 'Untitled thread',
      place: placeOf(parts, looks, project, thread.device),
      trail: looks.trail(trail, { id: thread.id, cwd: thread.info.cwd, device: thread.device }),
      ...(snoozed ? { end: backLabel(snoozed) } : { at: started ?? thread.info.updated }),
      status: statusOf(thread, jobs, change),
      to: { kind: threadRouteKind, id: thread.id },
      menu: () => threadMenu(parts, thread.id),
    },
    moved: isBack(thread) ? Math.max(thread.info.updated, thread.info.snoozed ?? 0) : thread.info.updated,
    snoozed,
    archived: Boolean(thread.info.archived),
    pinned: Boolean(thread.info.pinned),
  }
}

const draftTitle = (draft: ThreadDraft) => draft.text.trim().split('\n', 1)[0]?.trim() || plural(draft.attachments, 'attachment')

const draftEntry = (parts: MenuParts, looks: RowLooks, saved: Drafts, draft: ThreadDraft): ListEntry => ({
  row: {
    id: `draft:${draft.id}`,
    label: draftTitle(draft),
    end: 'Draft',
    place: projectPlaceOf(parts, looks, parts.projects.shown({ path: draft.cwd, device: draft.device })),
    at: draft.updated,
    to: { kind: draftRoute, id: draft.id },
    menu: () => draftMenu(saved, draft.id),
  },
  moved: draft.updated,
})

export const threadRow = (parts: MenuParts, thread: Thread, sources: RowSources) => threadEntry(parts, thread, runningJobs(parts.ctx, parts.threads), sources).row

export const threadEntries = (parts: MenuParts, sources: RowSources): ListEntry[] => {
  const saved = parts.ctx.get(drafts)
  const draftEntries = saved ? saved.list().map(draft => draftEntry(parts, sources.looks, saved, draft)) : []
  const jobsOf = runningJobs(parts.ctx, parts.threads)
  const listed = visibleThreads(parts.threads.list(), parts.agents)
  const built = [...draftEntries, ...listed.map(thread => threadEntry(parts, thread, jobsOf, sources))]
  return sources.cache ? sources.cache.reuse(built) : built
}
