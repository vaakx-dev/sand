import type { Message } from '@sand/chats/contract'
import { type EntryView, type EntryViews, freshEntry } from './contract'

const FRESH_NOTE = 'Earlier messages in this chat are left out from here on. What you saved to memory still holds.'

const messageView: EntryView = { type: 'message', message: entry => entry.data as Message }

const freshView: EntryView = {
  type: freshEntry,
  message: () => ({ role: 'user', content: [{ type: 'text', text: FRESH_NOTE }] }),
  resets: () => ({ keep: null }),
}

export const createViews = (): EntryViews => {
  const views = new Map<string, EntryView>([messageView, freshView].map(view => [view.type, view]))
  return {
    resetTypes: () => [...views.values()].filter(view => view.resets).map(view => view.type),
    register(view) {
      views.set(view.type, view)
      return () => {
        if (views.get(view.type) === view) views.delete(view.type)
      }
    },
    get: type => views.get(type),
  }
}
