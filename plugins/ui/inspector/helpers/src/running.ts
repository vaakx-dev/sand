import { threadOwners } from '@sand/chat/contract'
import { pulse } from '@sand/reactive'
import { threadsChange, type Thread, type Threads } from '@sand/web-client/contract'
import type { Context } from 'drydock'

const runningSubagents = (ctx: Context, threads: Pick<Threads, 'list'>) => {
  const changes = pulse(ctx, [threadsChange], [threadOwners])

  const starterOf = (subagent: Thread) => subagent.info.parent ?? ctx.get(threadOwners)?.owner(subagent.id)?.id

  return (owner: string) => {
    changes.version.get()
    return threads
      .list()
      .filter(subagent => subagent.info.kind === 'agent' && subagent.running && starterOf(subagent) === owner)
      .toSorted((a, b) => b.info.created - a.info.created)
  }
}

export { runningSubagents }
