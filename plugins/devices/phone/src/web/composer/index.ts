import { composer } from '@sand/composer/contract'
import { outbox } from '@sand/web-client/contract'
import { derive, effect } from '@sand/reactive'
import type { Ui } from '../ui'
import { deferredView } from '@sand/device-screen/deferred'
import { pcEntry } from './pc-entry'
import { connectionState } from './state'
import { threadPlace } from './thread-pc'

export const composerParts = (ui: Ui) => {
  const place = threadPlace(ui)
  const state = connectionState(
    ui,
    derive(() => place.pc.get()),
  )
  const pcs = pcEntry(ui, place)
  const waitsInOutbox = () => !place.draft.get() && Boolean(ui.ctx.get(outbox))
  ui.ctx.watch(composer, found => {
    if (!found) return
    const unhold = found.hold(() => (waitsInOutbox() ? undefined : state.holdReason()))
    const stopBanner = effect(() =>
      state.late.get() ? found.slot('banner', () => deferredView(ui.ctx, async () => (await import('./banner')).connectionBanner(ui, state))) : undefined,
    )
    const stopEntry = effect(() => (pcs.visible.get() ? found.plus(pcs.entry, 20) : undefined))
    return () => {
      void unhold()
      stopBanner()
      stopEntry()
    }
  })
}
