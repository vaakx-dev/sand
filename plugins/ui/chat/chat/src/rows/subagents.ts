import type { Row } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { plural } from '@sand/util'
import type { Thread, Threads } from '@sand/web-client/contract'
import { button, dynamicChild, span } from '@vaakx-dev/vrui'

interface WaitingSummary {
  running: number
  waiting: number
  name?: string
  descendants?: number
}

const activeDescendants = (threads: Threads, owner: string): number =>
  threads.children(owner).reduce((total, child) => {
    const nested = activeDescendants(threads, child.id)
    const self = child.running || child.waiting !== undefined ? 1 : 0
    return total + self + nested
  }, 0)

const activeChildren = (threads: Threads, owner: string) =>
  threads.children(owner).filter(child => child.running || child.waiting !== undefined || activeDescendants(threads, child.id) > 0)

const waitingDescendants = (threads: Threads, owner: string): number =>
  activeChildren(threads, owner).reduce(
    (total, child) => total + (child.waiting ? 1 : 0) + waitingDescendants(threads, child.id),
    0,
  )

const needsText = (waiting: number) => `${waiting} ${waiting === 1 ? 'needs' : 'need'} you`

const waitingLabel = ({ running, waiting, name, descendants }: WaitingSummary) => {
  if (running === 1 && name && descendants) {
    const detail = waiting ? `${plural(descendants, 'subagent')}, ${needsText(waiting)}` : plural(descendants, 'subagent')
    return `Waiting on ${name} (${detail})`
  }
  const base = `Waiting on ${plural(running, 'subagent')}`
  if (!waiting) return base
  return `${base} (${needsText(waiting)})`
}

const waitingRow = (kit: Kit, summary: WaitingSummary, openDetails: () => void): Row<WaitingSummary> => ({
  key: 'waiting-on-subagents',
  data: summary,
  view: data =>
    button(
      {
        type: 'button',
        class: 'chat-row mb-3 flex min-w-0 items-center gap-2 rounded-md text-left text-xs leading-6 text-neutral-500 transition-colors hover:text-neutral-200 touch:leading-8',
        onClick: openDetails,
      },
      span(
        { class: 'inline-flex w-3 shrink-0 justify-center' },
        dynamicChild(
          () => data.get().waiting > 0,
          needs => (needs ? kit.dot('warning') : kit.spinner('xs')),
        ),
      ),
      span({ class: 'min-w-0 truncate' }, () => waitingLabel(data.get())),
    ),
})

const subagentSummary = (threads: Threads, thread: Thread): WaitingSummary | undefined => {
  if (thread.turn) return undefined
  const active = activeChildren(threads, thread.id)
  if (!active.length) return undefined
  const waiting = waitingDescendants(threads, thread.id)
  if (active.length === 1) {
    const only = active[0]!
    const descendants = activeDescendants(threads, only.id)
    if (descendants > 0 && only.info.title) {
      return { running: 1, waiting, name: only.info.title, descendants }
    }
  }
  return { running: active.length, waiting }
}

const subagentRows = (kit: Kit, threads: Threads, thread: Thread, openDetails: () => void): Row[] => {
  const summary = subagentSummary(threads, thread)
  return summary ? [waitingRow(kit, summary, openDetails)] : []
}

export { subagentRows, subagentSummary, waitingLabel }
