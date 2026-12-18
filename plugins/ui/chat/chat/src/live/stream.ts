import { thought, type Item } from '@sand/transcript/contract'
import type { Thread } from '@sand/web-client/contract'
import type { Shown, TurnHead } from '../turns/fold'

type LiveBlock = Thread['live'][number]

interface LiveBlockSnapshot {
  type: LiveBlock['type']
  index: number
  done?: boolean
  text?: string
  input?: string
  id?: string
  name?: string
}

interface StreamBaseline {
  head: string | null
  live: LiveBlockSnapshot[]
  turnHead: TurnHead | undefined
  textKey: string | undefined
  textAt: number
}

export type StreamPatch =
  | { kind: 'full' }
  | { kind: 'noop' }
  | { kind: 'text'; rowKey: string; item: Extract<Item, { kind: 'text' }> }
  | { kind: 'turn'; rowKey: string; head: TurnHead }

const snapshotBlock = (block: LiveBlock): LiveBlockSnapshot => {
  if (block.type === 'tool') {
    return { type: block.type, index: block.index, id: block.id, name: block.name, input: block.input }
  }
  return { type: block.type, index: block.index, done: Boolean(block.done), text: block.text }
}

const sameBlock = (prev: LiveBlockSnapshot, next: LiveBlock) => {
  if (prev.type !== next.type || prev.index !== next.index) return false
  if (next.type === 'tool') return prev.id === next.id && prev.name === next.name && prev.input === next.input
  return prev.done === Boolean(next.done) && prev.text === next.text
}

export class StreamTracker {
  private baseline: StreamBaseline | undefined

  record(head: string | null, live: readonly LiveBlock[], folded: readonly Shown[]) {
    if (!live.length) {
      this.baseline = undefined
      return
    }
    const turnHead = folded.findLast((entry): entry is TurnHead => entry.kind === 'turn')
    const tail = folded.at(-1)
    const textItem = tail?.kind === 'item' && tail.item.kind === 'text' ? tail.item : undefined
    this.baseline = {
      head,
      live: live.map(snapshotBlock),
      turnHead,
      textKey: textItem?.key,
      textAt: textItem?.at ?? Date.now(),
    }
  }

  plan(head: string | null, live: readonly LiveBlock[], open: (key: string) => boolean): StreamPatch {
    const baseline = this.baseline
    if (!baseline || !live.length || baseline.head !== head || baseline.live.length !== live.length) return { kind: 'full' }

    const lastIndex = live.length - 1
    for (let index = 0; index < lastIndex; index++) {
      if (!sameBlock(baseline.live[index]!, live[index]!)) return { kind: 'full' }
    }

    const prev = baseline.live[lastIndex]!
    const next = live[lastIndex]!
    if (prev.type !== next.type || prev.index !== next.index) return { kind: 'full' }
    if (next.type === 'tool') return { kind: 'full' }
    if (prev.done !== Boolean(next.done)) return { kind: 'full' }
    if (prev.text === next.text) return { kind: 'noop' }

    if (next.type === 'text') {
      if (!baseline.textKey || !baseline.textKey.endsWith(`:${next.index}`)) return { kind: 'full' }
      prev.text = next.text
      return {
        kind: 'text',
        rowKey: `text:${baseline.textKey}`,
        item: { kind: 'text', key: baseline.textKey, text: next.text, streaming: !next.done, at: baseline.textAt },
      }
    }

    const turnHead = baseline.turnHead
    if (!turnHead || open(turnHead.key)) return { kind: 'full' }
    const nextBody = thought(next.text).body
    const thoughtKey = `${head ?? 'undefined'}:${next.index}`
    if (!nextBody) {
      if (turnHead.thought?.key === thoughtKey) return { kind: 'full' }
      prev.text = next.text
      return { kind: 'noop' }
    }
    prev.text = next.text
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
  }
}
