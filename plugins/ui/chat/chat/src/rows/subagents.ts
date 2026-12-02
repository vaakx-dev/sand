import type { Row } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { plural } from '@sand/util'
import type { Thread, Threads } from '@sand/web-client/contract'
import { div, span } from '@vaakx-dev/vrui'

const runningCount = (threads: Threads, thread: Thread) => threads.children(thread.id).filter(child => child.running).length

const waitingRow = (kit: Kit, count: number): Row<number> => ({
  key: 'waiting-on-subagents',
  data: count,
  view: data =>
    div(
      { class: 'chat-row mb-3 flex min-w-0 items-center gap-2 text-xs leading-6 text-neutral-500 touch:leading-8' },
      span({ class: 'inline-flex w-3 shrink-0 justify-center' }, kit.spinner('xs')),
      span({ class: 'min-w-0 truncate' }, () => `Waiting on ${plural(data.get(), 'subagent')}`),
    ),
})

export const subagentRows = (kit: Kit, threads: Threads, thread: Thread): Row[] => {
  if (thread.turn) return []
  const count = runningCount(threads, thread)
  return count ? [waitingRow(kit, count)] : []
}
