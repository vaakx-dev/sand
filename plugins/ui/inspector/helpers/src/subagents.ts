import { threadOwners } from '@sand/chat/contract'
import { owned, pulse } from '@sand/reactive'
import { copyPathAction, startedAgents, threadRows } from '@sand/threads-home/contract'
import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import { type ChipSource, type Row, shell, type Subject } from '@sand/ui-shell/contract'
import { threadRouteKind, threadsChange, type Thread, type Threads, type Turns } from '@sand/web-client/contract'
import type { Context } from 'drydock'
import { helperCard, stopAction } from './line'
import { listedSubagents } from './listed'

interface SubagentParts {
  kit: Kit
  threads: Threads
  turns: Turns
}

const titleOf = (subagent: Thread) => subagent.info.title || 'Subagent'

const startOf = (subagent: Thread) => subagent.started ?? subagent.info.created

const keyOf = (subagent: Thread) => [subagent.id, titleOf(subagent)].join(' ')

const placeIn = (owner: Subject['owner'], row: Row) => (owner === 'bot' ? row.place : undefined)

export const subagentsOf = (ctx: Context, { kit, threads, turns }: SubagentParts) => {
  const changes = pulse(ctx, [threadsChange], [threadRows, threadOwners])
  const startedBy = owned(ctx, () => changes.read(() => startedAgents(threads.list(), ctx.get(threadOwners))))
  const runningIn = (owner: string) => startedBy.get()(owner).filter(subagent => subagent.running)
  const listedIn = (owner: string) => listedSubagents(startedBy.get()(owner))

  const open = (subagent: Thread) => ctx.get(shell)?.open({ kind: threadRouteKind, id: subagent.id })

  const rowOf = (subagent: Thread): Row => {
    changes.version.get()
    return ctx.get(threadRows)?.row(subagent.id) ?? { id: subagent.id, label: titleOf(subagent), ...(subagent.running && { status: 'running' }), at: startOf(subagent) }
  }

  const listedRowOf = (owner: Subject['owner'], subagent: Thread): Row => {
    const row = rowOf(subagent)
    return { ...row, place: placeIn(owner, row) }
  }

  const menuOf = (subagent: Thread): MenuSpec => ({
    title: titleOf(subagent),
    actions: [
      copyPathAction(kit, subagent.info.cwd),
      { id: 'copy-id', group: 'copy', label: 'Copy ID', icon: 'copy', run: () => kit.copyText(subagent.id) },
      ...(subagent.running ? [stopAction(() => void turns.stop(subagent.id))] : []),
    ],
  })

  const render = (subject: () => Subject) =>
    helperCard(kit, {
      caption: 'Subagents',
      items: () => listedIn(subject().session),
      key: keyOf,
      line: subagent => ({ row: () => listedRowOf(subject().owner, subagent), menu: () => menuOf(subagent), open: () => open(subagent) }),
    })

  const chip: ChipSource = {
    key: 'running',
    label: 'running',
    title: 'Running subagents',
    order: 30,
    status: 'running',
    items: ({ owner }) => runningIn(owner).map(subagent => ({ ...rowOf(subagent), open: () => open(subagent) })),
  }

  return { shows: (subject: Subject) => listedIn(subject.session).length > 0, render, chip }
}
