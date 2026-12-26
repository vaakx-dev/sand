import { pcHello } from '@sand/devices-contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { ReactNode } from 'react'
import type { MenuAction, ShellRow } from '@sand/ui-shell/contract'
import { threadChange, type DraftTarget, type Thread, type Threads } from '@sand/web-client/contract'
import { sig, untrack } from '@sand/reactive'
import { service, type Context, type Dispose } from 'drydock'

export interface RowThread {
  id: string
  cwd: string
  device: string
}

export interface RowPart {
  id: string
  order?: number
  render(thread: RowThread): ReactNode
}

export interface ThreadRows {
  part(part: RowPart): Dispose
  row(thread: string): ShellRow | undefined
}

export interface Place {
  path: string
  device: string
}

export interface NewThreads {
  place(): Place
  open(): DraftTarget
}

const LISTED_KINDS = new Set<Thread['info']['kind']>(['thread', 'quick'])

export const listedThread = (thread: Thread) => LISTED_KINDS.has(thread.info.kind)

export { startedAgents, type StartedBy } from './agents'
export { groupCache, listGroups, type ListEntry } from './groups'
export { snoozeAction, snoozedUntil, isBack } from './snooze/actions'
export { wakeTimer } from './snooze/wake'

export const threadRows = service<ThreadRows>('threadRows')
export const newThreads = service<NewThreads>('newThreads')

export const copyPathAction = (kit: Kit, path: string): MenuAction => ({ id: 'copy-path', group: 'copy', label: 'Copy path', icon: 'folder', run: () => kit.copyText(path) })

type Folder = Omit<RowThread, 'id'>

const folderKey = ({ cwd, device }: Folder) => `${device}\0${cwd}`

interface FolderRequest {
  source: Folder
  fetching: boolean
  freshUntil: number
  timer?: ReturnType<typeof setTimeout>
}

export const folderFacts = <T>(ctx: Context, threads: Threads, load: (folder: Folder) => Promise<T>, cooldownMs = 0) => {
  const facts = sig<ReadonlyMap<string, T>>(new Map())
  const asked = new Map<string, FolderRequest>()
  const running = new Map<string, boolean>()

  function fetch(request: FolderRequest) {
    if (request.fetching || request.timer) return
    const wait = request.freshUntil - Date.now()
    if (wait > 0) {
      request.timer = setTimeout(() => {
        request.timer = undefined
        fetch(request)
      }, wait)
      return
    }
    request.fetching = true
    const at = folderKey(request.source)
    const keep = (value: T | undefined) => {
      request.fetching = false
      request.freshUntil = Date.now() + cooldownMs
      facts.update(current => {
        if (current.get(at) === value) return current
        const next = new Map(current)
        if (value === undefined) next.delete(at)
        else next.set(at, value)
        return next
      })
    }
    void load(request.source).then(keep, () => keep(undefined))
  }

  function reload(device: string) {
    for (const request of asked.values()) if (request.source.device === device) fetch(request)
  }

  ctx.effect(() => () => {
    for (const request of asked.values()) clearTimeout(request.timer)
  })
  ctx.on(threadChange, id => {
    const thread = threads.get(id)
    if (!thread) return
    const ended = running.get(id) && !thread.running
    running.set(id, thread.running)
    if (!ended) return
    const request = asked.get(folderKey({ cwd: thread.info.cwd, device: thread.device }))
    if (request) fetch(request)
  })
  ctx.on(pcHello, reload)
  return {
    get(source: Folder) {
      const key = folderKey(source)
      if (!asked.has(key)) {
        const request = { source, fetching: false, freshUntil: 0 }
        asked.set(key, request)
        untrack(() => fetch(request))
      }
      return facts.get().get(key)
    },
    reload,
  }
}
