import { threadOwners } from '@sand/chat/contract'
import { owned, pulse } from '@sand/reactive'
import { copyPathAction, startedAgents, threadRows } from '@sand/threads-home/contract'
import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import { type Row, shell, type Subject } from '@sand/ui-shell/contract'
import { threadRouteKind, threadsChange, type Thread, type Threads, type Turns } from '@sand/web-client/contract'
import { derive, div, list, show, type Sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import { helperLine, stopAction, type Line } from './line'
import { subagentGroups, type SubagentNode } from './listed'

interface SubagentParts {
  kit: Kit
  threads: Threads
  turns: Turns
}

const titleOf = (subagent: Thread) => subagent.info.title || 'Subagent'

const startOf = (subagent: Thread) => subagent.started ?? subagent.info.created

const placeIn = (owner: Subject['owner'], row: Row) => (owner !== 'thread' ? row.place : undefined)

const fallbackRow = (subagent: Thread): Row => ({
  id: subagent.id,
  label: titleOf(subagent),
  ...(subagent.waiting ? { status: 'waiting' } : subagent.running ? { status: 'running' } : {}),
  at: subagent.running ? startOf(subagent) : subagent.info.updated,
})

const subagentsOf = (ctx: Context, { kit, threads, turns }: SubagentParts) => {
  const changes = pulse(ctx, [threadsChange], [threadRows, threadOwners])
  const startedBy = owned(ctx, () => changes.read(() => startedAgents(threads.list(), ctx.get(threadOwners))))
  const groupsIn = (owner: string) => subagentGroups(startedBy.get(), owner)

  const open = (subagent: Thread) => ctx.get(shell)?.open({ kind: threadRouteKind, id: subagent.id })

  const rowOf = (subagent: Thread): Row => {
    changes.version.get()
    return ctx.get(threadRows)?.row(subagent.id) ?? fallbackRow(subagent)
  }

  const listedRowOf = (owner: Subject['owner'], subagent: Thread): Row => {
    const row = rowOf(subagent)
    const status = subagent.waiting ? 'waiting' : subagent.running ? 'running' : row.status
    return { ...row, status, place: placeIn(owner, row) }
  }

  const menuOf = (subagent: Thread): MenuSpec => ({
    title: titleOf(subagent),
    actions: [
      copyPathAction(kit, subagent.info.cwd),
      { id: 'copy-id', group: 'copy', label: 'Copy ID', icon: 'copy', run: () => kit.copyText(subagent.id) },
      ...(subagent.running ? [stopAction(() => void turns.stop(subagent.id))] : []),
    ],
  })

  const lineOf = (owner: () => Subject['owner'], current: () => Thread): Line => ({
    row: () => listedRowOf(owner(), current()),
    menu: () => menuOf(current()),
    open: () => open(current()),
  })

  const treeNode = (owner: () => Subject['owner'], node: Sig<SubagentNode>): HTMLElement =>
    div(
      { class: 'flex min-w-0 flex-col' },
      helperLine(kit, lineOf(owner, () => node.get().thread)),
      show(
        () => node.get().children.length > 0,
        () =>
          list(
            derive(() => node.get().children),
            child => child.thread.id,
            child => treeNode(owner, child),
            div({ class: 'ml-3 flex min-w-0 flex-col gap-px border-l border-neutral-700/70 pl-1.5' }),
          ),
      ),
    )

  const render = (subject: () => Subject) => {
    const groups = derive(() => groupsIn(subject().session))
    const running = derive(() => groups.get().running)
    const finished = derive(() => groups.get().finished)
    const owner = () => subject().owner
    return div(
      { class: 'flex min-w-0 flex-col' },
      show(
        () => running.get().length > 0,
        () =>
          div(
            { class: 'flex min-w-0 flex-col' },
            kit.cardCaption('Subagents'),
            list(
              running,
              node => node.thread.id,
              node => treeNode(owner, node),
              div({ class: 'flex min-w-0 flex-col gap-1.5' }),
            ),
          ),
      ),
      show(
        () => running.get().length > 0 && finished.get().length > 0,
        () => kit.cardRule(),
      ),
      show(
        () => finished.get().length > 0,
        () =>
          div(
            { class: 'flex min-w-0 flex-col' },
            kit.cardCaption('Finished'),
            list(
              finished,
              subagent => subagent.id,
              subagent => helperLine(kit, lineOf(owner, () => subagent.get())),
              div({ class: 'flex min-w-0 flex-col gap-px' }),
            ),
          ),
      ),
    )
  }

  const shows = (subject: Subject) => {
    const { running, finished } = groupsIn(subject.session)
    return running.length > 0 || finished.length > 0
  }

  return { shows, render }
}

export { subagentsOf }
