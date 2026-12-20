import type { Entry } from '@sand/chats/contract'
import type { Conversation, TurnInfo } from '@sand/engine/contract'
import type { HandoffStrategy, ProviderThreadInfo, Segment } from '../contract'
import type { HandoffEntry } from '../entry'
import type { HandoffStore } from '../store/handoffs'
import { fullBasis, headOf } from '../view/basis'
import { type Path, resetOf } from '../view/path'
import type { Producers } from '../view/producers'
import { CLIPS, itemsOf } from './items'
import { coverageText, handoffText, renderItem } from './render'
import { select } from './select'

export interface HandoffInput {
  conversation: Conversation
  turn: TurnInfo
  path: Path
  thread: ProviderThreadInfo
  strategy: HandoffStrategy
  made: Producers
  budget: number
}

interface Coverage {
  covered: Entry[]
  end: number
}

const coveredBy = (path: Path, thread: ProviderThreadInfo, strategy: HandoffStrategy, prompt: number): Coverage => {
  if (strategy === 'delta') {
    const head = headOf(thread.seen)
    return { covered: path.entries.slice(head === null ? 0 : path.index.get(head)! + 1, prompt), end: prompt }
  }
  const { segments, from } = fullBasis(path)
  const summaries = segments.flatMap(segment => ('summary' in segment ? [path.entries[path.index.get(segment.summary)!]!] : []))
  const end = Math.max(prompt, from)
  const tail = path.entries.slice(from, end).filter(entry => !resetOf(path, entry))
  return { covered: [...summaries, ...tail], end }
}

export const prepareHandoff = (handoffs: HandoffStore, { conversation, turn, path, thread, strategy, made, budget }: HandoffInput) => {
  const prompt = path.index.get(turn.prompt) ?? path.entries.length
  const { covered, end } = coveredBy(path, thread, strategy, prompt)
  const before = path.entries[end - 1]
  const clips = CLIPS[strategy]
  const items = itemsOf(path, covered, made, clips)
  if (!before || !items.length) return undefined
  const replyModelOf = new Map(items.flatMap(item => (item.role === 'assistant' && item.model ? [[item.id, item.model] as const] : [])))
  const otherModels = (ids: string[]) => [
    ...new Set(
      ids.flatMap(id => {
        const model = replyModelOf.get(id)
        return model && model !== thread.model ? [model] : []
      }),
    ),
  ]
  const first = covered.reduce((low, entry) => Math.min(low, entry.seq), Infinity)
  const last = covered.reduce((high, entry) => Math.max(high, entry.seq), 0)
  const estimate = coverageText({ models: otherModels(items.map(item => item.id)), first, last })
  const selected = select(items.map(renderItem(clips)), estimate, budget)
  const shownModels = otherModels(selected.items.map(item => item.id))
  const context = coverageText({ models: shownModels, first, last })(selected.items.length, selected.omitted.length)
  const text = handoffText(context, selected.items)
  const lastModel = items.findLast(item => item.role === 'assistant' && item.model)?.model ?? items.findLast(item => item.model)?.model
  const switched = lastModel !== undefined && lastModel !== thread.model
  const from = shownModels.length ? shownModels : switched ? [lastModel] : []
  const { id, save } = handoffs.prepare({
    conversation: conversation.id,
    turn: turn.id,
    thread: thread.id,
    generation: thread.generation,
    strategy,
    first,
    last,
    context,
    text,
    items: selected.items,
    omitted: selected.omitted,
  })
  const entry: HandoffEntry = {
    handoff: id,
    strategy,
    model: thread.model,
    from,
    selected: selected.items.length,
    omitted: selected.omitted.length,
    tokens: Buffer.byteLength(text),
  }
  return (): Segment[] => {
    save()
    if (switched) conversation.append('handoff', entry, { turn: turn.id })
    return [...(strategy === 'delta' ? thread.seen : []), { handoff: id, to: before.id }]
  }
}
