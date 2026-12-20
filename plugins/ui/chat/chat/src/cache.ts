import type { Entry, ToolCallBlock } from '@sand/chats/contract'
import { scriptCalls } from '@sand/scripts/contract'
import type { Item, Settled, TranscriptParts } from '@sand/transcript/contract'
import type { Thread } from '@sand/web-client/contract'
import { savedSends } from './sends'
import { slimCount } from './slim'

const pathKeyOf = (thread: Thread): unknown[] => [thread, thread.entries, thread.entries.size, slimCount(thread.entries), thread.info.head]

const runningKeyOf = (running: Map<string, number>) => (running.size ? [...running.keys()].join('\n') : '')

const settledKeyOf = (thread: Thread): unknown[] => [
  ...pathKeyOf(thread),
  thread.tools,
  runningKeyOf(thread.tools.running),
  thread.tools.results.size,
]

export const sameKey = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((value, index) => value === b[index])

export const itemCache = (parts: TranscriptParts) => {
  let cachedPath: { key: unknown[]; entries: Entry[]; requests: Set<string>; nested?: ToolCallBlock[] } | undefined
  let cachedSettled: { key: unknown[]; settled: Settled } | undefined

  const pathOf = (thread: Thread, load: () => Entry[]) => {
    const key = pathKeyOf(thread)
    if (!cachedPath || !sameKey(cachedPath.key, key)) cachedPath = { key, ...savedSends(load()) }
    return cachedPath
  }

  return {
    items(thread: Thread, load: () => Entry[]): Item[] {
      const key = settledKeyOf(thread)
      if (!cachedSettled || !sameKey(cachedSettled.key, key)) {
        cachedSettled = { key, settled: parts.settled(thread, pathOf(thread, load).entries) }
      }
      return parts.items(cachedSettled.settled, thread)
    },
    requests(thread: Thread, load: () => Entry[]): ReadonlySet<string> {
      return pathOf(thread, load).requests
    },
    nested(thread: Thread, load: () => Entry[]): ToolCallBlock[] {
      const entry = pathOf(thread, load)
      entry.nested ??= entry.entries.flatMap(scriptCalls).map(({ call }) => call)
      return entry.nested
    },
    reset() {
      cachedPath = undefined
      cachedSettled = undefined
    },
  }
}
