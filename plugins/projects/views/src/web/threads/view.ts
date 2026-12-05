import { draftRoute, threadRoute } from '@sand/chat/contract'
import { listedThread } from '@sand/threads-home/contract'
import type { ProjectGroup, Thread } from '@sand/web-client/contract'
import { derive, div, dynamicChild, list, show } from '@vaakx-dev/vrui'
import type { Parts } from '../parts'

const belongsToProject = (thread: Thread, group: ProjectGroup | undefined, projectId: string) => {
  if (!listedThread(thread)) return false
  if (thread.info.project === projectId) return true
  if (!group) return false
  return group.locations.some(location => location.device === thread.device && location.path === thread.info.cwd)
}

const threadTitle = (thread: Thread) => thread.info.title?.trim() || 'Untitled thread'

const threadState = (thread: Thread) => {
  if (thread.waiting || thread.childWaiting) return 'waiting' as const
  if (thread.running) return 'running' as const
  return 'idle' as const
}

const openNewThread = (parts: Parts, projectId: string) => {
  const { projects, threads, shell, composer } = parts.ctx
  const group = projects.get(projectId)
  const location = group?.locations.find(entry => !entry.missing) ?? group?.locations[0]
  const draft = threads.plan({
    cwd: location?.path ?? '',
    device: location?.device ?? threads.device(),
  })
  shell.open({ kind: draftRoute, id: draft.id })
  composer.focus()
}

const threadsView = (parts: Parts, projectId: string) => {
  const { kit, projects, threads, shell } = parts.ctx
  const items = derive(() => {
    parts.tick()
    const group = projects.get(projectId)
    return threads
      .list()
      .filter(thread => belongsToProject(thread, group, projectId))
      .toSorted((first, second) => (second.info.updated ?? second.info.created) - (first.info.updated ?? first.info.created))
  })

  const row = (thread: Thread) =>
    kit.listRow({
      title: threadTitle(thread),
      meta: thread.info.cwd || undefined,
      lead: kit.stateIcon(threadState(thread), 'sm', Boolean(thread.waiting || thread.childWaiting)),
      trail: kit.age(thread.info.updated ?? thread.info.created),
      opens: true,
      onClick: () => shell.open({ kind: threadRoute, id: thread.id }),
    })

  return kit.pageBody(
    {},
    kit.pageSection(
      {
        title: 'Threads',
        action: kit.secondaryAction({ size: 'sm', onClick: () => openNewThread(parts, projectId) }, kit.icon('plus', 'sm'), 'New thread'),
      },
      list(
        items,
        thread => thread.id,
        thread => dynamicChild(thread, row),
        div({ class: '-mx-2 flex flex-col' }),
      ),
      show(
        () => !items.get().length,
        () => kit.emptyState({ text: 'No threads in this project yet.' }),
      ),
    ),
  )
}

export { threadsView }
