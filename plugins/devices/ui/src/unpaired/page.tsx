import type { PagePairing } from '@sand/devices-contract'
import { place } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { derive, effect, sig, untrack, useComputed, useSignal } from '@sand/reactive'
import { reactView } from '@sand/device-screen/web'
import type { Dispose } from 'drydock'
import type { Ui } from '../ui'
import { busyCard, type CardParts, deniedCard, expiredCard, failedCard, removedCard, waitingCard, wrongKindCard } from './cards'

const hidden = new Set<PagePairing['phase']>(['checking', 'paired'])

const cardOf = (parts: CardParts, state: PagePairing, error: string) => {
  if (state.phase === 'requesting') return waitingCard(parts, state.request)
  if (state.phase === 'removed') return removedCard(parts, state)
  if (state.phase === 'denied') return deniedCard(parts)
  if (state.phase === 'failed') return failedCard(parts, state.error)
  if (state.phase === 'redeeming') return busyCard(parts, 'Pairing this browser…')
  if (state.phase === 'unpaired' && state.refused === 'invalid') return expiredCard(parts)
  if (state.phase === 'unpaired' && state.refused === 'wrong-kind') return wrongKindCard(parts)
  if (error) return failedCard(parts, error)
  return busyCard(parts, 'Asking to join…')
}

const autoAsk = (state: PagePairing) => state.phase === 'expired' || (state.phase === 'unpaired' && !state.refused)

export const unpairedPage = (ui: Ui) => {
  const asking = sig(false)
  const error = sig('')
  const state = ui.data.paired
  const shown = derive(() => !hidden.has(state.get().phase))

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
  function Cover() {
    const pc = useComputed(parts.pc)
    const busy = useSignal(asking)
    return (
      <div className="fixed inset-0 z-40 flex justify-center overflow-auto bg-neutral-900 px-4 py-10 md:py-16" style={{ scrollbarGutter: 'stable' }}>
        <div className="flex h-fit w-full max-w-xl flex-col" role="dialog" aria-label="Pair this browser">
          {cardOf({ ...parts, pc: () => pc, asking: () => busy }, useSignal(state), useSignal(error))}
        </div>
      </div>
    )
  }
  let unplace: Dispose | undefined
  effect(() => {
    const on = shown.get()
    untrack(() => {
      void unplace?.()
      unplace = on ? place(ui.ctx, 'overlay', () => reactView(<Cover />), 200) : undefined
    })
  })
}
