import { type Conversation, turns } from '@sand/engine/contract'
import type { ThreadsContext } from './context'
import type { ProviderThreadInfo, Segment } from './contract'
import { compactedSince, headOf, onPath } from './view/basis'
import { type Path, pathOf, resetOf } from './view/path'
import { cachedModels, producers, type TurnModel } from './view/producers'

const models = new WeakMap<ThreadsContext, TurnModel>()

const turnModelOf = (ctx: ThreadsContext): TurnModel => {
  const cached = models.get(ctx)
  if (cached) return cached
  const lookup = cachedModels(turn => ctx.get(turns)?.get(turn)?.selection.model)
  models.set(ctx, lookup)
  return lookup
}

function startOf(segment: Segment) {
  if ('entries' in segment) return segment.entries[0]
  return 'summary' in segment ? segment.summary : segment.to
}

export function currentPath(ctx: ThreadsContext, conversation: Conversation, thread?: ProviderThreadInfo, prompt?: string): Path {
  const views = ctx.entryViews
  const read = conversation.pathSince?.bind(conversation)
  if (!read) return pathOf(conversation.path(), views)
  const seen = thread?.seen ?? []
  const cursor = headOf(seen)
  let path = pathOf(read(cursor, views.resetTypes()), views)
  const include = (id?: string | null) => {
    if (id && !path.index.has(id) && path.entries[0]?.parent) path = pathOf(read(id), views)
  }

  include(cursor)
  if (thread && !onPath(seen, path)) return path
  if (thread && !compactedSince(thread.id, seen, path)) {
    const first = seen[0]
    if (!first) return pathOf(conversation.path(), views)
    include(startOf(first))
  }
  include(prompt)
  for (const entry of path.entries) {
    const reset = resetOf(path, entry)
    if (!reset) continue
    include(reset.keep)
    include(reset.pinned)
  }
  return path
}

export const madeBy = (ctx: ThreadsContext, path: Path) => producers(path, turnModelOf(ctx))
