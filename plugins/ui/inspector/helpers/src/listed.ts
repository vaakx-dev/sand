import type { Thread } from '@sand/web-client/contract'

const FINISHED_SHOWN = 4

const lastFinishedFirst = (a: Thread, b: Thread) => b.info.updated - a.info.updated

const listedSubagents = (started: Thread[]) => {
  const running = started.filter(subagent => subagent.running)
  const finished = started.filter(subagent => !subagent.running).toSorted(lastFinishedFirst).slice(0, FINISHED_SHOWN)
  return [...running, ...finished]
}

export { listedSubagents }
