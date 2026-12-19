import type { Bar, Bars, Metrics, ChatPlace, ChatRow, ChatsChange, PcChange, Report, TreeUse, Use } from './contract'
import { append, tails } from './series'

const startOf = (bars: Bars) => bars.end - bars.values.length + 1
const barAt = (bars: Bars, window: number): Bar | null | undefined => bars.values[window - startOf(bars)]

function barsChange(old: Bars, now: Bars) {
  const first = now.values.findIndex((bar, offset) => {
    const before = barAt(old, startOf(now) + offset)
    return before === undefined || before?.cpu !== bar?.cpu || before?.memory !== bar?.memory
  })
  return first === -1 ? undefined : { end: now.end, values: now.values.slice(first) }
}

function mergedBars(old: Bars, recent: Bars): Bars {
  const start = recent.end - old.values.length + 1
  const values = old.values.map((_, offset) => {
    const fresh = barAt(recent, start + offset)
    return fresh === undefined ? (barAt(old, start + offset) ?? null) : fresh
  })
  return { end: recent.end, values }
}

function samePlace(a: ChatPlace, b: ChatPlace) {
  if (a.kind === 'bot' || b.kind === 'bot') return a.kind === b.kind
  return a.cwd === b.cwd && a.project === b.project && a.quick === b.quick
}

function sameLabels(a: TreeUse[], b: TreeUse[]) {
  return a.length === b.length && a.every((tree, index) => tree.label === b[index]!.label && tree.kind === b[index]!.kind)
}

const sameUse = (a: Use, b: Use) => a.bytes === b.bytes && a.cpu === b.cpu
const metrics = (a: Use, b: Use) => ({ ...(a.bytes !== b.bytes && { bytes: b.bytes }), ...(a.cpu !== b.cpu && { cpu: b.cpu }) })

function metricChanges(old: Use, now: Use, before: TreeUse[], after: TreeUse[]): Metrics | undefined {
  let trees: Metrics['trees']
  after.forEach((tree, index) => {
    const previous = before[index]!
    if (sameUse(previous, tree)) return
    trees ??= {}
    trees[index] = metrics(previous, tree)
  })
  if (!trees && sameUse(old, now)) return
  return { ...metrics(old, now), ...(trees && { trees }) }
}

function mergedTrees(parts: TreeUse[], changes: Metrics['trees']) {
  return changes ? parts.map((part, i) => (changes[i] ? { ...part, ...changes[i] } : part)) : parts
}

function chatsChange(old: ChatRow[], now: ChatRow[], compact: boolean): ChatsChange | undefined {
  const prior = new Map(old.map(chat => [chat.conversation, chat]))
  const changed: ChatRow[] = []
  const updates = new Map<string, Metrics>()
  for (const chat of now) {
    const { conversation, trees } = chat
    const before = prior.get(conversation)
    prior.delete(conversation)
    if (!before || before.title !== chat.title || !samePlace(before.place, chat.place) || !sameLabels(before.trees, trees)) {
      changed.push(chat)
      continue
    }
    const delta = metricChanges(before, chat, before.trees, trees)
    if (!delta) continue
    if (compact) updates.set(conversation, delta)
    else changed.push(chat)
  }
  if (!changed.length && !prior.size && !updates.size) return
  if (!compact) return { changed, gone: [...prior.keys()] }
  return {
    ...(changed.length && { changed }),
    ...(prior.size && { gone: [...prior.keys()] }),
    ...(updates.size && { metrics: Object.fromEntries(updates) }),
  }
}

function mergedChats(old: ChatRow[], { changed = [], gone = [], metrics = {} }: ChatsChange) {
  const rows = new Map(old.map(chat => [chat.conversation, chat]))
  for (const id of gone) rows.delete(id)
  for (const row of changed) rows.set(row.conversation, row)
  for (const [id, { trees, ...update }] of Object.entries(metrics)) {
    const row = rows.get(id)
    if (row) rows.set(id, { ...row, ...update, trees: mergedTrees(row.trees, trees) })
  }
  return [...rows.values()].sort((a, b) => b.bytes - a.bytes)
}

function sandChange(old: Report, now: Report) {
  if (!sameLabels(old.sand.parts, now.sand.parts)) return { sand: now.sand }
  const delta = metricChanges(old.sand, now.sand, old.sand.parts, now.sand.parts)
  if (!delta) return
  return 'series' in now ? { sandMetrics: delta } : { sand: now.sand }
}

function changeOf(old: Report, now: Report): PcChange | undefined {
  const bars = 'bars' in old && 'bars' in now && barsChange(old.bars, now.bars)
  const series = 'series' in old && 'series' in now && tails(old.series, now.series)
  const chats = chatsChange(old.chats, now.chats, 'series' in now)
  const change: PcChange = {
    ...(old.totalBytes !== now.totalBytes && { totalBytes: now.totalBytes }),
    ...(old.freeBytes !== now.freeBytes && { freeBytes: now.freeBytes }),
    ...(old.cpu !== now.cpu && { cpu: now.cpu }),
    ...(old.cores !== now.cores && { cores: now.cores }),
    ...(bars && { bars }),
    ...(series && { series }),
    ...(chats && { chats }),
    ...sandChange(old, now),
    ...(!sameUse(old.other, now.other) && { other: now.other }),
  }
  return Object.keys(change).length ? change : undefined
}

function applied(report: Report, change: PcChange): Report {
  const { bars, series, chats, sandMetrics, ...simple } = change
  const next = { ...report, ...simple, chats: chats ? mergedChats(report.chats, chats) : report.chats }
  if (sandMetrics) {
    const { trees, ...use } = sandMetrics
    next.sand = { ...report.sand, ...use, parts: mergedTrees(report.sand.parts, trees) }
  }
  if ('series' in next && series) return { ...next, series: append(next.series, series) }
  if ('bars' in next && bars) return { ...next, bars: mergedBars(next.bars, bars) }
  return next
}

export { applied, changeOf }
