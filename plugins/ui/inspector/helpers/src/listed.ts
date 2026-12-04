import type { StartedBy } from '@sand/threads-home/contract'
import type { Thread } from '@sand/web-client/contract'

interface SubagentNode {
  thread: Thread
  children: SubagentNode[]
}

interface SubagentGroups {
  running: SubagentNode[]
  finished: Thread[]
}

const FINISHED_SHOWN = 4

const isActive = (subagent: Thread) => subagent.running || subagent.waiting !== undefined

const lastFinishedFirst = (a: Thread, b: Thread) => b.info.updated - a.info.updated

const runningTree = (startedBy: StartedBy, owner: string): SubagentNode[] =>
  startedBy(owner)
    .filter(isActive)
    .map(thread => ({ thread, children: runningTree(startedBy, thread.id) }))

const subagentGroups = (startedBy: StartedBy, owner: string): SubagentGroups => {
  const direct = startedBy(owner)
  const running = runningTree(startedBy, owner)
  const finished = direct.filter(subagent => !isActive(subagent)).toSorted(lastFinishedFirst).slice(0, FINISHED_SHOWN)
  return { running, finished }
}

export { subagentGroups, type SubagentGroups, type SubagentNode }
