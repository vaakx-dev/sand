import type { HybridContent } from '@sand/ui'
import { Watch } from '@sand/web-client/web/contract'
import { derive, sig } from '@sand/reactive'

interface Slotted {
  key: string
  build(): HybridContent
}

export const slotHost = () => {
  const slotted = sig<Slotted | undefined>(undefined)
  const key = derive(() => slotted.get()?.key ?? '')
  return {
    node: <Watch source={key}>{() => slotted.get()?.build()}</Watch>,
    show: (key: string, build: () => HybridContent) => slotted.set({ key, build }),
    clear: () => slotted.set(undefined),
  }
}
