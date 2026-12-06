import { isPrompt, isSlim, type Entry, type Message } from '@sand/chats/contract'
import { isRecord } from '@sand/util'

const TURN_PREFIX = 'turn:'

const hasToolKey = (entry: Entry, key: string) => {
  if (entry.type !== 'message' || !isRecord(entry.data) || !Array.isArray(entry.data.content)) return false
  const content = entry.data.content as Message['content']
  return content.some(
    block =>
      (block.type === 'tool_call' && block.id === key) ||
      (block.type === 'tool_result' && block.callId === key),
  )
}

const entryIdOf = (key: string) => key.split(':')[0] ?? key

const turnSlimIds = (path: Entry[], headKey: string) => {
  const startKey = headKey.slice(TURN_PREFIX.length)
  const startId = entryIdOf(startKey)
  const start = path.findIndex(entry => entry.id === startId || hasToolKey(entry, startKey))
  if (start < 0) return []
  const ids: string[] = []
  for (let index = start; index < path.length; index++) {
    const entry = path[index]!
    if (index > start && isPrompt(entry)) break
    if (isSlim(entry)) ids.push(entry.id)
  }
  return ids
}

const slimIdsFor = (path: Entry[], key: string): string[] => {
  if (!path.some(isSlim)) return []
  if (key.startsWith(TURN_PREFIX)) return turnSlimIds(path, key)
  const targetId = entryIdOf(key)
  return path.filter(entry => isSlim(entry) && (entry.id === targetId || hasToolKey(entry, key))).map(entry => entry.id)
}

const slimCount = (entries: Map<string, Entry>) => {
  let count = 0
  for (const entry of entries.values()) if (isSlim(entry)) count++
  return count
}

export { slimCount, slimIdsFor }
