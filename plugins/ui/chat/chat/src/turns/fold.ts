import type { ToolCallBlock } from '@sand/chats/contract'
import { thought, type Item } from '@sand/transcript/contract'
import { summaryOf } from './summary'

export type TurnPhase = 'thinking' | 'working' | 'waiting' | 'done'

export interface TurnHead {
  kind: 'turn'
  key: string
  phase: TurnPhase
  start: number | undefined
  end: number
  summary: string
  stepStarted: number | undefined
  thought: LiveThought | undefined
}

export interface LiveThought {
  key: string
  body: string
}

export interface ShownItem {
  kind: 'item'
  key: string
  item: Item
  rail: boolean
  last: boolean
}

export type Shown = ShownItem | TurnHead

export type Unfold = { kind: 'shown' } | { kind: 'turn'; key: string } | { kind: 'hidden' }

export interface FoldOptions {
  older: boolean
  running: boolean
  waiting: boolean
  streaming: boolean
  started: number | undefined
  nested: ToolCallBlock[]
  open(key: string): boolean
}

interface Turn {
  head?: Item
  body: Item[]
}

const opens = (item: Item) => item.opens !== undefined

const timeOf = (item: Item) => {
  if (item.kind === 'tools') return item.end
  if (item.kind === 'custom') return item.entry.at
  return 'at' in item ? item.at : undefined
}

const split = (items: Item[]) => {
  let current: Turn = { body: [] }
  const turns = [current]
  for (const item of items) {
    if (opens(item)) {
      current = { head: item, body: [] }
      turns.push(current)
    } else if (item.kind !== 'live') current.body.push(item)
  }
  return turns.filter(turn => turn.head || turn.body.length)
}

const pinned = (item: Item) => item.kind === 'custom' || item.kind === 'user'

const trailing = (item: Item) => item.kind === 'notice' || pinned(item)

const tail = (body: Item[]) => body.findLastIndex(item => !trailing(item)) + 1

const answered = (body: Item[]) => body[tail(body) - 1]?.kind === 'text'

const begun = (body: Item[]) => body.some(item => item.kind === 'text' || item.kind === 'tools')

const phaseOf = (body: Item[], running: boolean, options: FoldOptions): TurnPhase => {
  if (!running) return 'done'
  if (options.waiting) return 'waiting'
  return begun(body) ? 'working' : 'thinking'
}

const runningStarts = (item: Item) =>
  item.kind === 'tools' ? item.steps.flatMap(step => (step.kind === 'tool' && step.tool.status === 'running' && step.tool.started ? [step.tool.started] : [])) : []

const stepStartedOf = (work: Item[]) => {
  const starts = work.flatMap(runningStarts)
  return starts.length ? Math.min(...starts) : undefined
}

const thoughtsOf = (item: Item): LiveThought[] => {
  if (item.kind === 'thinking') return [{ key: item.key, body: thought(item.text).body }]
  if (item.kind === 'tools') return item.steps.flatMap(step => (step.kind === 'thinking' ? [{ key: step.key, body: thought(step.text).body }] : []))
  return []
}

const newestThought = (work: Item[]) => work.flatMap(thoughtsOf).findLast(({ body }) => body)

function shownTurn(turn: Turn, running: boolean, options: FoldOptions): Shown[] {
  const shown: Shown[] = []
  const body = turn.body
  const end = tail(body)
  let boundary = turn.head
  let from = 0

  function show(item: Item, rail = false) {
    shown.push({ kind: 'item', key: item.key, item, rail, last: false })
  }

  function group(to: number, reply?: Item) {
    const items = body.slice(from, to)
    const work = items.filter(item => !pinned(item))
    const active = running && (reply ? to + 1 : to) === end
    if ((!boundary && options.older) || (!active && !work.length)) {
      for (const item of items) if (pinned(item)) show(item)
      return
    }
    const first = boundary ?? body[0]!
    const key = `turn:${first.key}`
    const start = first.kind === 'tools' ? first.start : timeOf(first)
    const phase = phaseOf(body, active, options)
    shown.push({
      kind: 'turn',
      key,
      phase,
      start: active && !from ? (options.started ?? start) : start,
      end: Math.max(start ?? 0, reply ? timeOf(reply) ?? 0 : 0, ...work.map(item => timeOf(item) ?? 0)),
      summary: summaryOf(work, options.nested),
      stepStarted: phase === 'working' ? stepStartedOf(work) : undefined,
      thought: active ? newestThought(work) : undefined,
    })
    const expanded = options.open(key)
    for (const item of items) {
      if (pinned(item)) show(item)
      else if (expanded) show(item, true)
    }
  }

  if (boundary) show(boundary)
  for (let index = 0; index < end; index++) {
    const item = body[index]!
    if (item.kind !== 'text') continue
    group(index, item)
    show(item)
    boundary = item
    from = index + 1
  }
  if (from < end || !end) group(end)
  for (const item of body.slice(end)) show(item)
  return shown
}

const isRunning = (turn: Turn, last: boolean, options: FoldOptions) => last && options.running && (options.streaming || !answered(turn.body))

const isReply = (entry: Shown) => entry.kind === 'item' && entry.item.kind === 'text' && !entry.rail

const markLastReply = (shown: Shown[], last: number) =>
  last >= 0 ? shown.map((entry, index) => (index === last && entry.kind === 'item' ? { ...entry, last: true } : entry)) : shown

export const foldTurns = (items: Item[], options: FoldOptions): Shown[] => {
  const turns = split(items)
  const shown = turns.flatMap((turn, index) => shownTurn(turn, isRunning(turn, index === turns.length - 1, options), options))
  return markLastReply(shown, shown.findLastIndex(isReply))
}

interface CachedTurn {
  turn: Turn
  heads: { key: string; expanded: boolean }[]
  shown: Shown[]
}

interface PrefixCache {
  items: Item[]
  older: boolean
  nested: ToolCallBlock[]
  turns: CachedTurn[]
  shown: Shown[]
  lastReply: number
  shownWithLast: Shown[]
}

const lastOpenIndex = (items: Item[]) => {
  for (let index = items.length - 1; index >= 0; index--) {
    if (opens(items[index]!)) return index
  }
  return -1
}

const samePrefixItems = (cached: Item[], items: Item[], length: number) => {
  if (cached.length !== length) return false
  for (let index = 0; index < length; index++) {
    if (cached[index] !== items[index]) return false
  }
  return true
}

const sameNested = (a: ToolCallBlock[], b: ToolCallBlock[]) => a === b || (a.length === 0 && b.length === 0)

const buildCachedTurn = (turn: Turn, options: FoldOptions): CachedTurn => {
  const heads: CachedTurn['heads'] = []
  const shown = shownTurn(turn, false, {
    ...options,
    open(key) {
      const expanded = options.open(key)
      heads.push({ key, expanded })
      return expanded
    },
  })
  return { turn, heads, shown }
}

const flattenPrefix = (turns: CachedTurn[]) => {
  const shown = turns.flatMap(entry => entry.shown)
  const lastReply = shown.findLastIndex(isReply)
  return { shown, lastReply, shownWithLast: markLastReply(shown, lastReply) }
}

export class TurnFolder {
  private prefix: PrefixCache | undefined

  fold(items: Item[], options: FoldOptions): Shown[] {
    const cut = lastOpenIndex(items)
    if (cut <= 0) {
      this.prefix = undefined
      return foldTurns(items, options)
    }

    const prefix = this.prefixFor(items, cut, options)
    const body: Item[] = []
    for (let index = cut + 1; index < items.length; index++) {
      const item = items[index]!
      if (item.kind !== 'live') body.push(item)
    }
    const lastTurn: Turn = { head: items[cut], body }
    const tailShown = shownTurn(lastTurn, isRunning(lastTurn, true, options), options)
    const tailLast = tailShown.findLastIndex(isReply)
    if (tailLast >= 0) return prefix.shown.concat(markLastReply(tailShown, tailLast))
    return prefix.shownWithLast.concat(tailShown)
  }

  reset() {
    this.prefix = undefined
  }

  private prefixFor(items: Item[], cut: number, options: FoldOptions): PrefixCache {
    const cached = this.prefix
    if (cached && cached.older === options.older && sameNested(cached.nested, options.nested) && samePrefixItems(cached.items, items, cut)) {
      let changed = false
      for (const entry of cached.turns) {
        if (!entry.heads.some(head => options.open(head.key) !== head.expanded)) continue
        Object.assign(entry, buildCachedTurn(entry.turn, options))
        changed = true
      }
      if (changed) Object.assign(cached, flattenPrefix(cached.turns))
      return cached
    }
    const prefixItems = items.slice(0, cut)
    const turns = split(prefixItems).map(turn => buildCachedTurn(turn, options))
    const next: PrefixCache = { items: prefixItems, older: options.older, nested: options.nested, turns, ...flattenPrefix(turns) }
    this.prefix = next
    return next
  }
}

export const unfolding = (items: Item[], key: string, options: FoldOptions): Unfold => {
  const isItem = (entry: Shown) => entry.kind === 'item' && entry.key === key
  if (foldTurns(items, options).some(isItem)) return { kind: 'shown' }
  const opened = foldTurns(items, { ...options, open: () => true })
  const at = opened.findIndex(isItem)
  const head = opened.slice(0, Math.max(0, at)).findLast(entry => entry.kind === 'turn')
  return head ? { kind: 'turn', key: head.key } : { kind: 'hidden' }
}
