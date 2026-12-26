import { thought, type Item, type Step, type ToolGroup } from '@sand/transcript/contract'
import type { Thread } from '@sand/web-client/contract'
import type { FoldOptions, Shown, TurnHead } from '../turns/fold'
import { summaryOf } from '../turns/summary'

type LiveBlock = Thread['live'][number]

type ToolBlock = Extract<LiveBlock, { type: 'tool' }>

interface StreamBaseline {
  head: string | null
  live: LiveBlock[]
  work: Item[]
  nested: FoldOptions['nested']
  turnHead: TurnHead | undefined
  textKey: string | undefined
  textAt: number
}

export type StreamPatch =
  | { kind: 'full' }
  | { kind: 'noop' }
  | { kind: 'text'; rowKey: string; item: Extract<Item, { kind: 'text' }> }
  | { kind: 'item'; rowKey: string; item: Item; head?: TurnHead }
  | { kind: 'turn'; rowKey: string; head: TurnHead }

const updateGroup = (group: ToolGroup, step: Step) => ({
  ...group,
  steps: group.steps.map(previous => previous.key === step.key ? step : previous),
})

export class StreamTracker {
  private baseline: StreamBaseline | undefined
  private running: ToolGroup[] = []

  constructor(private tool?: (block: ToolBlock) => Step | undefined) {}

  record(head: string | null, live: readonly LiveBlock[], folded: readonly Shown[], items: Item[] = [], nested: FoldOptions['nested'] = []) {
    this.running = []
    for (const entry of folded) {
      if (entry.kind !== 'item' || entry.item.kind !== 'tools') continue
      if (entry.item.steps.some(step => step.kind === 'tool' && step.tool.status === 'running')) this.running.push(entry.item)
    }
    if (!live.length) {
      this.baseline = undefined
      return
    }
    const turnHead = folded.findLast((entry): entry is TurnHead => entry.kind === 'turn')
    const tail = folded.at(-1)
    const textItem = tail?.kind === 'item' && tail.item.kind === 'text' ? tail.item : undefined
    this.baseline = {
      head,
      live: [...live],
      work: items.slice(items.findLastIndex(item => item.opens !== undefined || item.kind === 'text') + 1),
      nested,
      turnHead,
      textKey: textItem?.key,
      textAt: textItem?.at ?? Date.now(),
    }
  }

  progress(logs: Thread['tools']['logs']) {
    const changed: ToolGroup[] = []
    for (const [index, group] of this.running.entries()) {
      let next = group
      for (const step of group.steps) {
        if (step.kind !== 'tool') continue
        const progress = logs.get(step.tool.call.id)
        if (!progress || progress === step.tool.progress) continue
        next = updateGroup(next, { ...step, tool: { ...step.tool, progress } })
      }
      if (next === group) continue
      this.running[index] = next
      changed.push(next)
    }
    return changed
  }

  plan(head: string | null, live: readonly LiveBlock[], open: (key: string) => boolean): StreamPatch {
    const baseline = this.baseline
    if (!baseline || !live.length || baseline.head !== head || baseline.live.length !== live.length) return { kind: 'full' }

    const lastIndex = live.length - 1
    for (let index = 0; index < lastIndex; index++) {
      if (baseline.live[index] !== live[index]) return { kind: 'full' }
    }

    const prev = baseline.live[lastIndex]!
    const next = live[lastIndex]!
    if (prev.type !== next.type || prev.index !== next.index) return { kind: 'full' }
    baseline.live[lastIndex] = next
    if (next.type === 'tool') {
      if (prev.type !== 'tool' || prev.name !== next.name || prev.id !== next.id) return { kind: 'full' }
      if (prev.input === next.input) return { kind: 'noop' }
      const step = this.tool?.(next)
      const group = baseline.work.findLast(item => item.kind === 'tools' && item.steps.some(step => step.key === next.id))
      const turn = baseline.turnHead
      if (!step || group?.kind !== 'tools' || !turn) return { kind: 'full' }
      const item = updateGroup(group, step)
      baseline.work[baseline.work.indexOf(group)] = item
      const summary = summaryOf(baseline.work, baseline.nested)
      const changed = summary !== turn.summary
      const head = changed ? { ...turn, summary } : turn
      baseline.turnHead = head
      if (open(turn.key)) return { kind: 'item', rowKey: `tools:${item.key}`, item, head: changed ? head : undefined }
      return changed ? { kind: 'turn', rowKey: head.key, head } : { kind: 'noop' }
    }
    if (prev.type === 'tool') return { kind: 'full' }
    if (Boolean(prev.done) !== Boolean(next.done)) return { kind: 'full' }
    if (prev.text === next.text) return { kind: 'noop' }

    if (next.type === 'text') {
      if (!baseline.textKey || !baseline.textKey.endsWith(`:${next.index}`)) return { kind: 'full' }
      return {
        kind: 'text',
        rowKey: `text:${baseline.textKey}`,
        item: { kind: 'text', key: baseline.textKey, text: next.text, streaming: !next.done, at: baseline.textAt },
      }
    }

    const turnHead = baseline.turnHead
    if (!turnHead) return { kind: 'full' }
    const thoughtKey = `${head ?? 'undefined'}:${next.index}`
    if (open(turnHead.key)) {
      const item = baseline.work.findLast(item => item.kind === 'thinking' && item.key === thoughtKey ||
        item.kind === 'tools' && item.steps.some(step => step.key === thoughtKey))
      if (item?.kind === 'thinking') return { kind: 'item', rowKey: `thinking:${item.key}`, item: { ...item, text: next.text } }
      if (item?.kind !== 'tools') return { kind: 'full' }
      const group = updateGroup(item, { kind: 'thinking', key: thoughtKey, text: next.text, streaming: !next.done })
      return { kind: 'item', rowKey: `tools:${item.key}`, item: group }
    }
    const nextBody = thought(next.text).body
    if (!nextBody) {
      if (turnHead.thought?.key === thoughtKey) return { kind: 'full' }
      return { kind: 'noop' }
    }
    if (turnHead.thought?.key === thoughtKey && turnHead.thought.body === nextBody) return { kind: 'noop' }
    const nextHead: TurnHead = {
      ...turnHead,
      thought: { key: thoughtKey, body: nextBody },
    }
    baseline.turnHead = nextHead
    return { kind: 'turn', rowKey: nextHead.key, head: nextHead }
  }

  reset() {
    this.baseline = undefined
    this.running = []
  }
}
