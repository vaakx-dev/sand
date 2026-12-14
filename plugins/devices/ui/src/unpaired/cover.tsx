import type { PagePairing } from '@sand/devices-contract'
import { useComputed, useSignal, type Sig } from '@sand/reactive'
import { reactView } from '@sand/device-screen/web'
import { busyCard, type CardParts, deniedCard, expiredCard, failedCard, removedCard, waitingCard, wrongKindCard } from './cards'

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

export function pairingCover(parts: CardParts, asking: Sig<boolean>, error: Sig<string>) {
  const state = parts.ui.data.paired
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
  return reactView(<Cover />)
}
