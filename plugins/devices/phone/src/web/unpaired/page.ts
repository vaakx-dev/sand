import type { PagePairing } from '@sand/devices-contract'
import { place } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { derive, effect, sig, untrack, onTimeout } from '@sand/reactive'
import { deferredView } from '@sand/device-screen/deferred'
import type { Dispose } from 'drydock'
import type { Ui } from '../ui'
import type { CardParts } from './cards'

const hidden = new Set<PagePairing['phase']>(['checking', 'paired'])

const autoAsk = (state: PagePairing) => state.phase === 'expired' || (state.phase === 'unpaired' && !state.refused)

export const unpairedPage = (ui: Ui) => {
  const asking = sig(false)
  const error = sig('')
  const state = ui.data.paired
  const redeeming = derive(() => state.get().phase === 'redeeming')
  const slow = sig(false)
  effect(() => {
    slow.set(false)
    if (redeeming.get()) return onTimeout(() => slow.set(true), 400)
  })
  const shown = derive(() => !hidden.has(state.get().phase) && (!redeeming.get() || slow.get()))

  const ask = async () => {
    if (asking.get()) return
    asking.set(true)
    error.set('')
    try {
      await ui.ctx.pcs.requestJoin()
    } catch (failure) {
      error.set(errorMessage(failure))
    } finally {
      asking.set(false)
    }
  }

  const parts: CardParts = { ui, pc: () => ui.data.nameOf(ui.data.homeId()), ask: () => void ask(), asking: () => asking.get() }

  effect(() => {
    const current = state.get()
    if (autoAsk(current)) untrack(() => void ask())
  })
  let unplace: Dispose | undefined
  effect(() => {
    const on = shown.get()
    untrack(() => {
      void unplace?.()
      unplace = on
        ? place(ui.ctx, 'overlay', () => deferredView(ui.ctx, async () => (await import('./cover')).pairingCover(parts, asking, error)), 200)
        : undefined
    })
  })
}
