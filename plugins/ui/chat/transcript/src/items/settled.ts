import type { CompactionRecord } from '@sand/compaction/contract'
import type { TurnEnding } from '@sand/turns-contract/contract'
import type { SessionSettings } from '@sand/model/contract'
import type { Item, NoticeTone, Owner, Settled } from '../contract'
import { type Entry, feedbackLine, hasToolResult, isInternalFeedback, type Message, type ToolCallBlock, type UserPart, userParts } from '@sand/chats/contract'
import { tokens } from '@sand/util'
import { itemCollector } from './collect'
import { toolResults, toolStatus } from './results'
import { taggedItems, untagged } from './tagged'

export type DescribeSettings = (settings: SessionSettings) => string | undefined

const endings: Record<string, { text: string; tone: NoticeTone }> = {
  interrupted: { text: 'Interrupted', tone: 'dim' },
  error: { text: 'The turn failed', tone: 'error' },
  lost: { text: 'Sand stopped during this turn', tone: 'error' },
  limited: { text: 'Out of usage', tone: 'error' },
  reloaded: { text: 'Paused for a sand update · carries on by itself', tone: 'dim' },
}

const endingNotice = ({ stopReason, error }: TurnEnding): { text: string; tone: NoticeTone } | undefined => {
  if (stopReason === 'interrupted' && error) return { text: `Stopped · ${error}`, tone: 'error' }
  const known = endings[stopReason]
  if (!known) return error ? { text: error, tone: 'error' } : undefined
  return { text: error ? `${known.text}: ${error}` : known.text, tone: known.tone }
}

export const endingType = (stopReason: string) => `turn-ending:${stopReason}`

const settingsText = (settings: SessionSettings) =>
  [settings.model ?? 'no model chosen', settings.effort && `${settings.effort} effort`, settings.speed === 'fast' && 'fast'].filter(Boolean).join(' · ')

const compactedText = ({ before, after }: CompactionRecord) =>
  before && after ? `Conversation compacted · ${tokens(before)} → ${tokens(after)} tokens` : 'Conversation compacted'

const opening = ([first, ...rest]: Item[], start: string): Item[] => (first ? [{ ...first, opens: start }, ...rest] : [])

export const userItems = (entry: Entry, parts: UserPart[], steer: boolean, custom: (type: string) => boolean): Item[] => {
  const shown = untagged(parts, custom).filter(part => part.kind !== 'feedback')
  const feedback = parts.flatMap(part => (part.kind === 'feedback' && !isInternalFeedback(part.feedback) ? [part.feedback] : []))
  const asked: Item[] = shown.length ? [{ kind: 'user', key: entry.id, parts: shown, steer, at: entry.at }] : []
  const items = [
    ...taggedItems(entry, parts, custom),
    ...asked,
    ...feedback.map((note, index): Item => ({ kind: 'notice', key: `${entry.id}:f${index}`, text: feedbackLine(note), tone: 'dim' })),
  ]
  return steer ? items : opening(items, entry.id)
}

export const settledItems = (owner: Owner, path: Entry[], custom: (type: string) => boolean, describe: DescribeSettings, onUnknown?: (type: string) => void): Settled => {
  const results = toolResults(owner, path)
  const list = itemCollector()
  let last = path[0]?.at ?? Date.now()
  let talked = Boolean(path[0]?.parent)
  let previousTurn: string | undefined

  const tool = (call: ToolCallBlock, at: number) =>
    list.step(
      {
        kind: 'tool',
        key: call.id,
        tool: { call, result: results.get(call.id), status: toolStatus(call, owner, results), thread: owner.id, started: owner.tools?.running.get(call.id) },
      },
      last,
      at,
    )

  const user = (entry: Entry, message: Message) => {
    list.extend(entry.at)
    const parts = userParts(message)
    const steer = hasToolResult(message) || (entry.turn !== undefined && entry.turn === previousTurn)
    const items = parts.length ? userItems(entry, parts, steer, custom) : []
    if (items.length) list.emit(...items)
  }

  const assistant = (entry: Entry, message: Message) =>
    message.content.forEach((block, index) => {
      const key = `${entry.parent}:${index}`
      if (block.type === 'text' && block.text.trim()) list.emit({ kind: 'text', key, text: block.text, streaming: false, at: entry.at })
      if (block.type === 'thinking' && block.thinking.trim()) list.thinking(key, block.thinking, false, entry.at)
      if (block.type === 'tool_call') tool(block, entry.at)
    })

  const settings = (entry: Entry) => {
    list.close()
    if (list.items.at(-1)?.key.startsWith('settings:')) list.items.pop()
    const chosen = entry.data as SessionSettings
    const text = describe(chosen) ?? settingsText(chosen)
    list.items.push({ kind: 'notice', key: `settings:${entry.id}`, text: `${talked ? 'Switched to' : 'Using'} ${text}`, tone: 'rule' })
  }

  const ending = (entry: Entry) => {
    const turnEnding = entry.data as TurnEnding
    const type = endingType(turnEnding.stopReason)
    if (custom(type)) return list.emit({ kind: 'custom', key: entry.id, entry: { ...entry, type } })
    const notice = endingNotice(turnEnding)
    if (notice) list.emit({ kind: 'notice', key: entry.id, ...notice })
  }

  for (const entry of path) {
    if (custom(entry.type)) list.emit({ kind: 'custom', key: entry.id, entry })
    else if (entry.type === 'compaction') list.emit({ kind: 'notice', key: entry.id, text: compactedText(entry.data as CompactionRecord), tone: 'dim' })
    else if (entry.type === 'settings') settings(entry)
    else if (entry.type === 'turn-ending') ending(entry)
    else if (entry.type === 'message') {
      const message = entry.data as Message
      talked = true
      if (message.role === 'user') user(entry, message)
      else assistant(entry, message)
    } else onUnknown?.(entry.type)
    last = entry.at
    previousTurn = entry.turn ?? previousTurn
  }

  return { items: list.items, group: list.group, last, head: path.at(-1)?.id }
}
