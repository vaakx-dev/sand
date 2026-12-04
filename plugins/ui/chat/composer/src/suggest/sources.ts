import { registry } from '@sand/reactive'
import type { ChatRef, Suggester } from '../contract'

export const createSuggesters = () => {
  const sources = registry<Suggester>()
  return {
    of: (chat: ChatRef) => sources.items.get().map(source => source(chat)).findLast(Boolean),
    add: sources.add,
  }
}

export type Suggesters = ReturnType<typeof createSuggesters>
