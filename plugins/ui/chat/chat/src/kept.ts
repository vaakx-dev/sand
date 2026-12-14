import { collectScope, whenSettled } from '@sand/reactive'
import { retainedViews } from '@sand/ui'
import type { ChatLook } from './contract'
import type { ChatView } from './controller'

export const keptViews = (build: (id: string) => ChatView) => {
  const kept = retainedViews<ChatLook>(8, build)
  const preparing = new Map<string, () => void>()
  const prepare = (id: string) => {
    if (preparing.has(id)) return
    const stop = collectScope(() =>
      whenSettled(() => {
        preparing.delete(id)
        kept.prepare(id)
      }),
    ).value
    preparing.set(id, stop)
  }

  const clear = () => {
    for (const stop of preparing.values()) stop()
    preparing.clear()
    kept.clear()
  }

  return { Host: kept.Host, view: kept.view, prepare, clear }
}
